package wkshoes;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;

/**
 * Embedded HTTP server for WK Shoes storefront, admin APIs, image uploads, and static assets.
 */
public final class Server {

    private static final String SESSION_COOKIE = "wk_admin_session";
    private static final int MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB (supports base64 image upload)

    private final Path publicDir;
    private final Path uploadsDir;
    private final StoreService service;

    public Server(Path rootDir) {
        this.publicDir = rootDir.resolve("public").toAbsolutePath().normalize();
        this.uploadsDir = publicDir.resolve("uploads").toAbsolutePath().normalize();
        StoreRepository repo = new StoreRepository(rootDir.resolve("data").resolve("store.json").toAbsolutePath().normalize());
        this.service = new StoreService(repo);
    }

    public static void main(String[] args) throws IOException {
        int port = 8090;
        String envPort = System.getenv("PORT");
        if (envPort != null && !envPort.isBlank()) {
            port = Integer.parseInt(envPort.trim());
        }
        if (args.length > 0 && !args[0].isBlank()) {
            port = Integer.parseInt(args[0].trim());
        }

        Path root = Paths.get("").toAbsolutePath().normalize();
        Server app = new Server(root);
        HttpServer http = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 64);
        http.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        http.createContext("/", app::handle);
        http.start();

        System.out.println("WK Shoes server running at http://localhost:" + port);
        System.out.println("Admin portal available at http://localhost:" + port + "/admin");
    }

    private void handle(HttpExchange ex) throws IOException {
        String method = ex.getRequestMethod().toUpperCase(Locale.ROOT);
        String rawPath = ex.getRequestURI().getRawPath();
        String path = rawPath == null ? "/" : rawPath;
        Map<String, String> query = parseQuery(ex.getRequestURI().getRawQuery());

        try {
            if ("OPTIONS".equals(method)) {
                ex.getResponseHeaders().set("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
                ex.sendResponseHeaders(204, -1);
                return;
            }

            if (path.startsWith("/api/")) {
                handleApi(ex, method, path, query);
                return;
            }

            if ("GET".equals(method) || "HEAD".equals(method)) {
                handleStatic(ex, path, "HEAD".equals(method));
                return;
            }

            sendJson(ex, 405, Map.of("error", "Method not allowed"));
        } catch (StoreService.ApiException apiEx) {
            sendJson(ex, apiEx.status(), Map.of("error", apiEx.getMessage()));
        } catch (IllegalArgumentException badReq) {
            sendJson(ex, 400, Map.of("error", badReq.getMessage()));
        } catch (Exception unexpected) {
            unexpected.printStackTrace();
            sendJson(ex, 500, Map.of("error", "Internal server error"));
        } finally {
            ex.close();
        }
    }

    private void handleApi(HttpExchange ex, String method, String path, Map<String, String> query) throws IOException {
        // ---- Public Endpoints ----
        if ("GET".equals(method) && "/api/health".equals(path)) {
            sendJson(ex, 200, Map.of("ok", true, "shop", "WK Shoes"));
            return;
        }
        if ("GET".equals(method) && "/api/store".equals(path)) {
            sendJson(ex, 200, service.getPublicStore());
            return;
        }
        if ("POST".equals(method) && "/api/orders".equals(path)) {
            Map<String, Object> body = readJsonBody(ex);
            sendJson(ex, 201, service.placeOrder(body));
            return;
        }
        if ("GET".equals(method) && "/api/orders/track".equals(path)) {
            sendJson(ex, 200, service.trackOrder(query.get("orderNumber"), query.get("phone")));
            return;
        }

        // ---- Admin Auth Endpoints ----
        if ("POST".equals(method) && "/api/admin/login".equals(path)) {
            Map<String, Object> body = readJsonBody(ex);
            Map<String, Object> auth = service.login(Json.str(body, "username"), Json.str(body, "password"));
            String token = Json.str(auth, "token");
            setSessionCookie(ex, token, 7L * 24 * 3600);
            Map<String, Object> out = new LinkedHashMap<>(auth);
            out.remove("token");
            sendJson(ex, 200, out);
            return;
        }
        if ("POST".equals(method) && "/api/admin/logout".equals(path)) {
            Security.SessionInfo session = requireAdmin(ex, false);
            if (session != null) {
                service.logoutAllSessions();
            }
            setSessionCookie(ex, "", 0);
            sendJson(ex, 200, Map.of("ok", true));
            return;
        }

        // ---- Protected Admin Endpoints ----
        Security.SessionInfo admin = requireAdmin(ex, true);
        if (admin == null) return;

        if ("GET".equals(method) && "/api/admin/me".equals(path)) {
            sendJson(ex, 200, service.getAdminProfile(admin));
            return;
        }
        if ("POST".equals(method) && "/api/admin/credentials".equals(path)) {
            Map<String, Object> body = readJsonBody(ex);
            Map<String, Object> updated = service.changeAdminCredentials(
                    Json.str(body, "currentPassword"),
                    Json.str(body, "newUsername"),
                    Json.str(body, "newPassword"));
            setSessionCookie(ex, Json.str(updated, "token"), 7L * 24 * 3600);
            Map<String, Object> out = new LinkedHashMap<>(updated);
            out.remove("token");
            sendJson(ex, 200, out);
            return;
        }

        // Categories
        if ("GET".equals(method) && "/api/admin/categories".equals(path)) {
            sendJson(ex, 200, Map.of("categories", service.listCategoriesAdmin()));
            return;
        }
        if ("POST".equals(method) && "/api/admin/categories".equals(path)) {
            sendJson(ex, 201, service.saveCategory(null, readJsonBody(ex)));
            return;
        }
        if ("PUT".equals(method) && path.startsWith("/api/admin/categories/")) {
            String id = tailSegment(path, "/api/admin/categories/");
            sendJson(ex, 200, service.saveCategory(id, readJsonBody(ex)));
            return;
        }
        if ("DELETE".equals(method) && path.startsWith("/api/admin/categories/")) {
            String id = tailSegment(path, "/api/admin/categories/");
            service.deleteCategory(id, query.get("reassignTo"));
            sendJson(ex, 200, Map.of("deleted", true));
            return;
        }

        // Products & Inventory
        if ("GET".equals(method) && "/api/admin/products".equals(path)) {
            sendJson(ex, 200, Map.of("products", service.listProductsAdmin()));
            return;
        }
        if ("POST".equals(method) && "/api/admin/products".equals(path)) {
            sendJson(ex, 201, service.saveProduct(null, readJsonBody(ex)));
            return;
        }
        if ("PUT".equals(method) && path.startsWith("/api/admin/products/")) {
            String id = tailSegment(path, "/api/admin/products/");
            sendJson(ex, 200, service.saveProduct(id, readJsonBody(ex)));
            return;
        }
        if ("DELETE".equals(method) && path.startsWith("/api/admin/products/")) {
            String id = tailSegment(path, "/api/admin/products/");
            service.deleteProduct(id);
            sendJson(ex, 200, Map.of("deleted", true));
            return;
        }
        if ("PATCH".equals(method) && path.startsWith("/api/admin/inventory/")) {
            String id = tailSegment(path, "/api/admin/inventory/");
            Map<String, Object> body = readJsonBody(ex);
            sendJson(ex, 200, service.updateInventorySizes(id, Json.asMap(body.get("sizes"))));
            return;
        }

        // Orders
        if ("GET".equals(method) && "/api/admin/orders".equals(path)) {
            List<Map<String, Object>> list = service.listOrdersAdmin(
                    query.get("status"), query.get("month"), query.get("q"));
            sendJson(ex, 200, Map.of("orders", list));
            return;
        }
        if ("PATCH".equals(method) && path.startsWith("/api/admin/orders/")) {
            String id = tailSegment(path, "/api/admin/orders/");
            sendJson(ex, 200, service.updateOrder(id, readJsonBody(ex)));
            return;
        }
        if ("DELETE".equals(method) && path.startsWith("/api/admin/orders/")) {
            String id = tailSegment(path, "/api/admin/orders/");
            service.deleteOrder(id);
            sendJson(ex, 200, Map.of("deleted", true));
            return;
        }

        // Analytics, Expenses & CSV Export
        if ("GET".equals(method) && "/api/admin/analytics".equals(path)) {
            sendJson(ex, 200, service.getAnalytics(query.get("month")));
            return;
        }
        if ("GET".equals(method) && "/api/admin/expenses".equals(path)) {
            sendJson(ex, 200, Map.of("expenses", service.listExpenses(query.get("month"))));
            return;
        }
        if ("POST".equals(method) && "/api/admin/expenses".equals(path)) {
            sendJson(ex, 201, service.createExpense(readJsonBody(ex)));
            return;
        }
        if ("DELETE".equals(method) && path.startsWith("/api/admin/expenses/")) {
            String id = tailSegment(path, "/api/admin/expenses/");
            service.deleteExpense(id);
            sendJson(ex, 200, Map.of("deleted", true));
            return;
        }
        if ("GET".equals(method) && "/api/admin/reports/monthly.csv".equals(path)) {
            String month = query.getOrDefault("month", "ALL");
            String csv = service.exportMonthlyCsv(month);
            byte[] bytes = csv.getBytes(StandardCharsets.UTF_8);
            Headers h = ex.getResponseHeaders();
            h.set("Content-Type", "text/csv; charset=utf-8");
            h.set("Content-Disposition", "attachment; filename=\"wk-shoes-income-" + safeFileSlug(month) + ".csv\"");
            h.set("Cache-Control", "no-store");
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(bytes);
            }
            return;
        }

        // Settings
        if ("GET".equals(method) && "/api/admin/settings".equals(path)) {
            sendJson(ex, 200, service.getSettingsAdmin());
            return;
        }
        if ("PUT".equals(method) && "/api/admin/settings".equals(path)) {
            sendJson(ex, 200, service.updateSettings(readJsonBody(ex)));
            return;
        }

        // Image Upload (JSON base64 dataUrl)
        if ("POST".equals(method) && "/api/admin/upload".equals(path)) {
            sendJson(ex, 201, handleImageUpload(readJsonBody(ex)));
            return;
        }

        sendJson(ex, 404, Map.of("error", "API route not found"));
    }

    private Map<String, Object> handleImageUpload(Map<String, Object> body) throws IOException {
        String filename = Json.str(body, "filename", "shoe.jpg");
        String dataUrl = Json.str(body, "dataUrl");
        if (dataUrl.isBlank()) {
            throw new StoreService.ApiException(400, "No image data provided.");
        }

        String base64Part = dataUrl;
        int comma = dataUrl.indexOf(',');
        if (comma >= 0) {
            base64Part = dataUrl.substring(comma + 1);
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(base64Part);
        } catch (IllegalArgumentException e) {
            throw new StoreService.ApiException(400, "Invalid base64 image payload.");
        }
        if (bytes.length == 0 || bytes.length > 5 * 1024 * 1024) {
            throw new StoreService.ApiException(400, "Image must be under 5 MB.");
        }

        String ext = detectImageExtension(bytes);
        if (ext == null) {
            throw new StoreService.ApiException(400, "Unsupported image format. Upload JPG, PNG, or WEBP.");
        }

        Files.createDirectories(uploadsDir);
        String base = filename.replaceAll("\\.[^.]+$", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (base.isEmpty()) base = "product";
        if (base.length() > 32) base = base.substring(0, 32);

        String savedName = base + "-" + UUID.randomUUID().toString().substring(0, 6) + ext;
        Path dest = uploadsDir.resolve(savedName).normalize();
        if (!dest.startsWith(uploadsDir)) {
            throw new StoreService.ApiException(400, "Invalid upload path.");
        }
        Files.write(dest, bytes);
        return Map.of("url", "/uploads/" + savedName);
    }

    private static String detectImageExtension(byte[] b) {
        if (b.length >= 3 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8 && (b[2] & 0xFF) == 0xFF) {
            return ".jpg";
        }
        if (b.length >= 8 && (b[0] & 0xFF) == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) {
            return ".png";
        }
        if (b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') {
            return ".webp";
        }
        return null;
    }

    private void handleStatic(HttpExchange ex, String rawPath, boolean headOnly) throws IOException {
        String cleanPath = URLDecoder.decode(rawPath, StandardCharsets.UTF_8);
        if ("/".equals(cleanPath)) {
            cleanPath = "/index.html";
        } else if ("/admin".equals(cleanPath) || "/admin/".equals(cleanPath)) {
            cleanPath = "/admin.html";
        }

        String rel = cleanPath.startsWith("/") ? cleanPath.substring(1) : cleanPath;
        Path target = publicDir.resolve(rel).toAbsolutePath().normalize();
        if (!target.startsWith(publicDir) || !Files.exists(target) || Files.isDirectory(target)) {
            byte[] notFound = "404 Not Found".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
            ex.sendResponseHeaders(404, headOnly ? -1 : notFound.length);
            if (!headOnly) {
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(notFound);
                }
            }
            return;
        }

        String mime = guessMime(target.getFileName().toString());
        byte[] data = Files.readAllBytes(target);
        Headers h = ex.getResponseHeaders();
        h.set("Content-Type", mime);
        if (mime.startsWith("text/html") || mime.contains("javascript") || mime.startsWith("text/css")) {
            h.set("Cache-Control", "no-cache");
        } else {
            h.set("Cache-Control", "public, max-age=86400");
        }
        ex.sendResponseHeaders(200, headOnly ? -1 : data.length);
        if (!headOnly) {
            try (OutputStream os = ex.getResponseBody()) {
                os.write(data);
            }
        }
    }

    private Security.SessionInfo requireAdmin(HttpExchange ex, boolean rejectIfMissing) throws IOException {
        String token = extractToken(ex);
        Security.SessionInfo info = service.authenticate(token);
        if (info == null && rejectIfMissing) {
            sendJson(ex, 401, Map.of("error", "Admin authentication required"));
            return null;
        }
        return info;
    }

    private static String extractToken(HttpExchange ex) {
        String auth = ex.getRequestHeaders().getFirst("Authorization");
        if (auth != null && auth.startsWith("Bearer ")) {
            return auth.substring(7).trim();
        }
        List<String> cookieHeaders = ex.getRequestHeaders().get("Cookie");
        if (cookieHeaders == null) return null;
        for (String header : cookieHeaders) {
            for (String part : header.split(";")) {
                String trimmed = part.trim();
                int eq = trimmed.indexOf('=');
                if (eq > 0 && SESSION_COOKIE.equals(trimmed.substring(0, eq).trim())) {
                    return trimmed.substring(eq + 1).trim();
                }
            }
        }
        return null;
    }

    private static void setSessionCookie(HttpExchange ex, String value, long maxAgeSeconds) {
        String cookie = SESSION_COOKIE + "=" + value
                + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAgeSeconds;
        ex.getResponseHeaders().add("Set-Cookie", cookie);
    }

    private static Map<String, Object> readJsonBody(HttpExchange ex) throws IOException {
        try (InputStream is = ex.getRequestBody()) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int total = 0;
            int n;
            while ((n = is.read(chunk)) != -1) {
                total += n;
                if (total > MAX_BODY_BYTES) {
                    throw new StoreService.ApiException(413, "Request payload is too large.");
                }
                buf.write(chunk, 0, n);
            }
            String text = buf.toString(StandardCharsets.UTF_8);
            if (text.isBlank()) return new LinkedHashMap<>();
            return Json.parseObject(text);
        }
    }

    private static void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
        byte[] bytes = Json.stringify(payload, false).getBytes(StandardCharsets.UTF_8);
        Headers h = ex.getResponseHeaders();
        h.set("Content-Type", "application/json; charset=utf-8");
        h.set("Cache-Control", "no-store");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String tailSegment(String path, String prefix) {
        String tail = path.substring(prefix.length());
        int slash = tail.indexOf('/');
        return slash >= 0 ? tail.substring(0, slash) : tail;
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        Map<String, String> map = new LinkedHashMap<>();
        if (rawQuery == null || rawQuery.isBlank()) return map;
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                String k = URLDecoder.decode(pair.substring(0, eq), StandardCharsets.UTF_8);
                String v = URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
                map.put(k, v);
            } else if (!pair.isEmpty()) {
                map.put(URLDecoder.decode(pair, StandardCharsets.UTF_8), "");
            }
        }
        return map;
    }

    private static String safeFileSlug(String raw) {
        String s = raw == null ? "all" : raw.replaceAll("[^a-zA-Z0-9_-]", "");
        return s.isEmpty() ? "all" : s;
    }

    private static String guessMime(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }
}
