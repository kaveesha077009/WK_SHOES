package wkshoes;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Core business logic for WK Shoes storefront, WhatsApp ordering, inventory, and admin analytics.
 */
public final class StoreService {

    public static final ZoneId SL_ZONE = ZoneId.of("Asia/Colombo");
    private static final Set<String> VALID_STATUSES = Set.of(
            "PENDING", "CONFIRMED", "PACKED", "DISPATCHED", "DELIVERED", "CANCELLED");
    private static final Set<String> VALID_PAYMENT_STATUSES = Set.of("UNPAID", "PAID");
    private static final Set<String> VALID_PAYMENT_METHODS = Set.of("COD", "BANK_TRANSFER", "WHATSAPP_PAY");
    public static final List<String> SL_DISTRICTS = List.of(
            "Colombo", "Gampaha", "Kalutara", "Kandy", "Matale", "Nuwara Eliya",
            "Galle", "Matara", "Hambantota", "Jaffna", "Kilinochchi", "Mannar",
            "Vavuniya", "Mullaitivu", "Batticaloa", "Ampara", "Trincomalee",
            "Kurunegala", "Puttalam", "Anuradhapura", "Polonnaruwa",
            "Badulla", "Moneragala", "Ratnapura", "Kegalle");

    private final StoreRepository repo;

    public StoreService(StoreRepository repo) {
        this.repo = repo;
    }

    public static final class ApiException extends RuntimeException {
        private final int status;

        public ApiException(int status, String message) {
            super(message);
            this.status = status;
        }

        public int status() {
            return status;
        }
    }

    // ---------- Public Storefront ----------

    public Map<String, Object> getPublicStore() {
        return repo.read(store -> {
            Map<String, Object> settings = new LinkedHashMap<>(Json.asMap(store.get("settings")));
            long lowStockThreshold = Json.lng(settings, "lowStockThreshold", 3);

            List<Map<String, Object>> categories = new ArrayList<>();
            for (Object cObj : Json.asList(store.get("categories"))) {
                Map<String, Object> c = Json.asMap(cObj);
                if (Json.bool(c, "active", true)) {
                    categories.add(new LinkedHashMap<>(c));
                }
            }
            categories.sort(Comparator.comparingLong(c -> Json.lng(c, "sortOrder", 999)));

            Set<String> activeCatIds = new TreeSet<>();
            for (Map<String, Object> c : categories) {
                activeCatIds.add(Json.str(c, "id"));
            }

            List<Map<String, Object>> products = new ArrayList<>();
            for (Object pObj : Json.asList(store.get("products"))) {
                Map<String, Object> p = Json.asMap(pObj);
                if (!Json.bool(p, "active", true)) continue;
                products.add(sanitizePublicProduct(p, lowStockThreshold));
            }

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("settings", settings);
            out.put("categories", categories);
            out.put("products", products);
            out.put("districts", SL_DISTRICTS);
            return out;
        });
    }

    public Map<String, Object> placeOrder(Map<String, Object> body) {
        String customerName = Json.str(body, "customerName").trim();
        String customerPhone = Json.str(body, "customerPhone").trim();
        String address = Json.str(body, "address").trim();
        String city = Json.str(body, "city").trim();
        String district = Json.str(body, "district").trim();
        String paymentMethod = Json.str(body, "paymentMethod", "COD").trim().toUpperCase(Locale.ROOT);
        String notes = Json.str(body, "notes").trim();
        List<Object> rawItems = Json.asList(body.get("items"));

        if (customerName.length() < 2) throw new ApiException(400, "Please enter your full name.");
        if (!isValidLkPhone(customerPhone)) {
            throw new ApiException(400, "Please enter a valid Sri Lankan mobile/WhatsApp number (e.g. 0767462070).");
        }
        if (address.length() < 4) throw new ApiException(400, "Please enter your delivery street address.");
        if (city.isBlank()) throw new ApiException(400, "Please enter your city/town.");
        if (district.isBlank()) throw new ApiException(400, "Please select your district.");
        if (!VALID_PAYMENT_METHODS.contains(paymentMethod)) paymentMethod = "COD";
        if (rawItems.isEmpty()) throw new ApiException(400, "Your cart is empty.");

        final String finalPaymentMethod = paymentMethod;

        return repo.write(store -> {
            Map<String, Object> settings = Json.asMap(store.get("settings"));
            List<Object> products = Json.asList(store.get("products"));
            List<Object> orders = Json.asList(store.get("orders"));

            Map<String, Map<String, Object>> productById = new LinkedHashMap<>();
            for (Object pObj : products) {
                Map<String, Object> p = Json.asMap(pObj);
                productById.put(Json.str(p, "id"), p);
            }

            // Aggregate quantities per (productId, size) first so duplicate lines can't bypass stock checks.
            Map<String, Long> requestedByKey = new LinkedHashMap<>();
            List<Map<String, Object>> normalizedReq = new ArrayList<>();
            for (Object itemObj : rawItems) {
                Map<String, Object> req = Json.asMap(itemObj);
                String pid = Json.str(req, "productId").trim();
                String size = Json.str(req, "size").trim();
                long qty = Json.lng(req, "qty", 0);
                if (pid.isEmpty() || size.isEmpty() || qty <= 0 || qty > 50) {
                    throw new ApiException(400, "Invalid item quantity or size in cart.");
                }
                String key = pid + "::" + size;
                requestedByKey.merge(key, qty, Long::sum);
            }

            for (Map.Entry<String, Long> e : requestedByKey.entrySet()) {
                String[] parts = e.getKey().split("::", 2);
                String pid = parts[0];
                String size = parts[1];
                long qty = e.getValue();

                Map<String, Object> prod = productById.get(pid);
                if (prod == null || !Json.bool(prod, "active", true)) {
                    throw new ApiException(400, "One of the selected shoes is no longer available.");
                }
                Map<String, Object> sizes = Json.asMap(prod.get("sizes"));
                long available = Json.lng(sizes, size, 0);
                if (available < qty) {
                    String pname = Json.str(prod, "name");
                    throw new ApiException(409, available <= 0
                            ? pname + " (Size " + size + ") is out of stock."
                            : "Only " + available + " pair(s) left for " + pname + " (Size " + size + ").");
                }
                Map<String, Object> line = new LinkedHashMap<>();
                line.put("prod", prod);
                line.put("size", size);
                line.put("qty", qty);
                normalizedReq.add(line);
            }

            // Deduct stock and build authoritative order lines.
            List<Object> orderItems = new ArrayList<>();
            long subtotal = 0;
            long totalCost = 0;

            for (Map<String, Object> entry : normalizedReq) {
                @SuppressWarnings("unchecked")
                Map<String, Object> prod = (Map<String, Object>) entry.get("prod");
                String size = (String) entry.get("size");
                long qty = (Long) entry.get("qty");

                Map<String, Object> sizes = Json.asMap(prod.get("sizes"));
                long current = Json.lng(sizes, size, 0);
                sizes.put(size, current - qty);

                long unitPrice = Json.lng(prod, "sellingPrice", 0);
                long unitCost = Json.lng(prod, "costPrice", 0);
                long lineTotal = unitPrice * qty;
                long lineCost = unitCost * qty;
                subtotal += lineTotal;
                totalCost += lineCost;

                List<Object> imgs = Json.asList(prod.get("images"));
                String thumb = imgs.isEmpty() ? "" : String.valueOf(imgs.get(0));

                Map<String, Object> item = new LinkedHashMap<>();
                item.put("productId", Json.str(prod, "id"));
                item.put("productName", Json.str(prod, "name"));
                item.put("sku", Json.str(prod, "sku"));
                item.put("categoryId", Json.str(prod, "categoryId"));
                item.put("size", size);
                item.put("qty", qty);
                item.put("unitPrice", unitPrice);
                item.put("unitCost", unitCost);
                item.put("lineTotal", lineTotal);
                item.put("lineCost", lineCost);
                item.put("image", thumb);
                orderItems.add(item);
            }

            long deliveryFee = calculateDeliveryFee(settings, district, subtotal);
            long total = subtotal + deliveryFee;

            long seq = Json.lng(store, "orderSeq", orders.size() + 1L) + 1L;
            store.put("orderSeq", seq);

            LocalDate today = LocalDate.now(SL_ZONE);
            String dateTag = today.format(DateTimeFormatter.BASIC_ISO_DATE);
            String monthKey = today.format(DateTimeFormatter.ofPattern("yyyy-MM"));
            String orderNumber = String.format("WK-%s-%04d", dateTag, seq);
            String orderId = "ord-" + UUID.randomUUID().toString().substring(0, 8);
            String nowIso = Instant.now().toString();

            Map<String, Object> order = new LinkedHashMap<>();
            order.put("id", orderId);
            order.put("orderNumber", orderNumber);
            order.put("createdAt", nowIso);
            order.put("monthKey", monthKey);
            order.put("customerName", customerName);
            order.put("customerPhone", customerPhone);
            order.put("customerWhatsappIntl", normalizeLkPhoneIntl(customerPhone));
            order.put("address", address);
            order.put("city", city);
            order.put("district", district);
            order.put("paymentMethod", finalPaymentMethod);
            order.put("status", "PENDING");
            order.put("paymentStatus", "UNPAID");
            order.put("items", orderItems);
            order.put("subtotal", subtotal);
            order.put("deliveryFee", deliveryFee);
            order.put("total", total);
            order.put("totalCost", totalCost);
            order.put("grossProfit", subtotal - totalCost);
            order.put("stockDeducted", true);
            order.put("notes", notes);
            order.put("trackingNote", "");

            orders.add(0, order);

            String waMessage = buildOrderWhatsappMessage(settings, order);
            String waIntl = Json.str(settings, "whatsappIntl", "94767462070");
            String waUrl = "https://wa.me/" + waIntl + "?text=" + URLEncoder.encode(waMessage, StandardCharsets.UTF_8)
                    .replace("+", "%20");

            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("order", sanitizePublicOrder(order));
            resp.put("whatsappMessage", waMessage);
            resp.put("whatsappUrl", waUrl);
            resp.put("bankDetails", Json.str(settings, "bankDetails"));
            return resp;
        });
    }

    public Map<String, Object> trackOrder(String orderNumber, String phone) {
        String targetNum = orderNumber == null ? "" : orderNumber.trim().toUpperCase(Locale.ROOT);
        String targetTail = phoneTail9(phone);
        if (targetNum.isEmpty() || targetTail.length() < 9) {
            throw new ApiException(400, "Enter both your Order Number (e.g. WK-...) and phone number.");
        }

        return repo.read(store -> {
            Map<String, Object> settings = Json.asMap(store.get("settings"));
            for (Object oObj : Json.asList(store.get("orders"))) {
                Map<String, Object> o = Json.asMap(oObj);
                String num = Json.str(o, "orderNumber").toUpperCase(Locale.ROOT);
                String oTail = phoneTail9(Json.str(o, "customerPhone"));
                if (num.equals(targetNum) && oTail.equals(targetTail)) {
                    Map<String, Object> res = new LinkedHashMap<>();
                    res.put("order", sanitizePublicOrder(o));
                    String waIntl = Json.str(settings, "whatsappIntl", "94767462070");
                    String msg = "Hello WK Shoes, I would like an update on my order " + num + ".";
                    res.put("whatsappUrl", "https://wa.me/" + waIntl + "?text=" +
                            URLEncoder.encode(msg, StandardCharsets.UTF_8).replace("+", "%20"));
                    return res;
                }
            }
            throw new ApiException(404, "No order found matching that Order Number and phone number.");
        });
    }

    // ---------- Admin Authentication ----------

    public Map<String, Object> login(String username, String password) {
        String u = username == null ? "" : username.trim();
        String p = password == null ? "" : password;
        return repo.read(store -> {
            Map<String, Object> admin = Json.asMap(store.get("admin"));
            String storedUser = Json.str(admin, "username");
            String storedHash = Json.str(admin, "passwordHash");
            if (!storedUser.equals(u) || !Security.verifyPassword(p, storedHash)) {
                throw new ApiException(401, "Invalid admin username or password.");
            }
            long version = Json.lng(admin, "sessionVersion", 1L);
            String secret = Json.str(admin, "sessionSecret");
            String token = Security.createSessionToken(storedUser, version, secret, 7L * 24 * 3600);
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("token", token);
            out.put("username", storedUser);
            out.put("mustChangePassword", Json.bool(admin, "mustChangePassword", false));
            return out;
        });
    }

    public Security.SessionInfo authenticate(String token) {
        if (token == null || token.isBlank()) return null;
        return repo.read(store -> {
            Map<String, Object> admin = Json.asMap(store.get("admin"));
            String secret = Json.str(admin, "sessionSecret");
            long version = Json.lng(admin, "sessionVersion", 1L);
            return Security.verifySessionToken(token, secret, version);
        });
    }

    public Map<String, Object> getAdminProfile(Security.SessionInfo session) {
        return repo.read(store -> {
            Map<String, Object> admin = Json.asMap(store.get("admin"));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("username", session.username());
            out.put("mustChangePassword", Json.bool(admin, "mustChangePassword", false));
            return out;
        });
    }

    public void logoutAllSessions() {
        repo.write(store -> {
            Map<String, Object> admin = Json.asMap(store.get("admin"));
            long ver = Json.lng(admin, "sessionVersion", 1L);
            admin.put("sessionVersion", ver + 1L);
            return null;
        });
    }

    public Map<String, Object> changeAdminCredentials(String currentPassword, String newUsername, String newPassword) {
        String u = newUsername == null ? "" : newUsername.trim();
        String p = newPassword == null ? "" : newPassword;
        if (u.length() < 3) throw new ApiException(400, "Username must be at least 3 characters.");
        if (!p.isEmpty() && p.length() < 6) {
            throw new ApiException(400, "New password must be at least 6 characters.");
        }
        return repo.write(store -> {
            Map<String, Object> admin = Json.asMap(store.get("admin"));
            if (!Security.verifyPassword(currentPassword, Json.str(admin, "passwordHash"))) {
                throw new ApiException(401, "Current password is incorrect.");
            }
            admin.put("username", u);
            if (!p.isEmpty()) {
                admin.put("passwordHash", Security.hashPassword(p));
                admin.put("mustChangePassword", false);
            }
            long newVer = Json.lng(admin, "sessionVersion", 1L) + 1L;
            admin.put("sessionVersion", newVer);
            String token = Security.createSessionToken(u, newVer, Json.str(admin, "sessionSecret"), 7L * 24 * 3600);
            Map<String, Object> res = new LinkedHashMap<>();
            res.put("token", token);
            res.put("username", u);
            res.put("mustChangePassword", Json.bool(admin, "mustChangePassword", false));
            return res;
        });
    }

    // ---------- Admin Categories ----------

    public List<Map<String, Object>> listCategoriesAdmin() {
        return repo.read(store -> {
            Map<String, Long> counts = new LinkedHashMap<>();
            for (Object pObj : Json.asList(store.get("products"))) {
                String cid = Json.str(Json.asMap(pObj), "categoryId");
                counts.merge(cid, 1L, Long::sum);
            }
            List<Map<String, Object>> list = new ArrayList<>();
            for (Object cObj : Json.asList(store.get("categories"))) {
                Map<String, Object> c = new LinkedHashMap<>(Json.asMap(cObj));
                c.put("productCount", counts.getOrDefault(Json.str(c, "id"), 0L));
                list.add(c);
            }
            list.sort(Comparator.comparingLong(c -> Json.lng(c, "sortOrder", 999)));
            return list;
        });
    }

    public Map<String, Object> saveCategory(String existingId, Map<String, Object> body) {
        String name = Json.str(body, "name").trim();
        if (name.length() < 2) throw new ApiException(400, "Category name is required.");
        String description = Json.str(body, "description").trim();
        long sortOrder = Json.lng(body, "sortOrder", 10);
        boolean active = Json.bool(body, "active", true);
        String slug = slugify(Json.str(body, "slug").isBlank() ? name : Json.str(body, "slug"));

        return repo.write(store -> {
            List<Object> categories = Json.asList(store.get("categories"));
            if (existingId != null) {
                for (Object cObj : categories) {
                    Map<String, Object> c = Json.asMap(cObj);
                    if (existingId.equals(Json.str(c, "id"))) {
                        c.put("name", name);
                        c.put("slug", slug);
                        c.put("description", description);
                        c.put("sortOrder", sortOrder);
                        c.put("active", active);
                        return new LinkedHashMap<>(c);
                    }
                }
                throw new ApiException(404, "Category not found.");
            }
            String id = "cat-" + UUID.randomUUID().toString().substring(0, 6);
            Map<String, Object> cat = new LinkedHashMap<>();
            cat.put("id", id);
            cat.put("name", name);
            cat.put("slug", slug);
            cat.put("description", description);
            cat.put("sortOrder", sortOrder);
            cat.put("active", active);
            categories.add(cat);
            return new LinkedHashMap<>(cat);
        });
    }

    public void deleteCategory(String id, String reassignToId) {
        repo.write(store -> {
            List<Object> categories = Json.asList(store.get("categories"));
            List<Object> products = Json.asList(store.get("products"));

            Map<String, Object> target = null;
            for (Object cObj : categories) {
                Map<String, Object> c = Json.asMap(cObj);
                if (id.equals(Json.str(c, "id"))) {
                    target = c;
                    break;
                }
            }
            if (target == null) throw new ApiException(404, "Category not found.");

            long usedBy = 0;
            for (Object pObj : products) {
                if (id.equals(Json.str(Json.asMap(pObj), "categoryId"))) usedBy++;
            }

            if (usedBy > 0) {
                if (reassignToId == null || reassignToId.isBlank() || reassignToId.equals(id)) {
                    throw new ApiException(409,
                            "This category has " + usedBy + " product(s). Choose another category to move them into before deleting.");
                }
                boolean validReassign = false;
                for (Object cObj : categories) {
                    if (reassignToId.equals(Json.str(Json.asMap(cObj), "id"))) {
                        validReassign = true;
                        break;
                    }
                }
                if (!validReassign) throw new ApiException(400, "Target reassignment category does not exist.");
                for (Object pObj : products) {
                    Map<String, Object> p = Json.asMap(pObj);
                    if (id.equals(Json.str(p, "categoryId"))) {
                        p.put("categoryId", reassignToId);
                    }
                }
            }
            categories.remove(target);
            return null;
        });
    }

    // ---------- Admin Products & Inventory ----------

    public List<Map<String, Object>> listProductsAdmin() {
        return repo.read(store -> {
            long threshold = Json.lng(Json.asMap(store.get("settings")), "lowStockThreshold", 3);
            List<Map<String, Object>> list = new ArrayList<>();
            for (Object pObj : Json.asList(store.get("products"))) {
                Map<String, Object> p = new LinkedHashMap<>(Json.asMap(pObj));
                enrichStockFields(p, threshold);
                list.add(p);
            }
            return list;
        });
    }

    public Map<String, Object> saveProduct(String existingId, Map<String, Object> body) {
        String name = Json.str(body, "name").trim();
        String sku = Json.str(body, "sku").trim();
        String categoryId = Json.str(body, "categoryId").trim();
        String brand = Json.str(body, "brand", "WK Shoes").trim();
        long sellingPrice = Json.lng(body, "sellingPrice", -1);
        long costPrice = Json.lng(body, "costPrice", -1);
        long compareAtPrice = Math.max(0, Json.lng(body, "compareAtPrice", 0));
        String color = Json.str(body, "color").trim();
        String description = Json.str(body, "description").trim();
        boolean featured = Json.bool(body, "featured", false);
        boolean active = Json.bool(body, "active", true);

        if (name.length() < 2) throw new ApiException(400, "Product name is required.");
        if (categoryId.isEmpty()) throw new ApiException(400, "Category is required.");
        if (sellingPrice < 0) throw new ApiException(400, "Selling price must be 0 or greater.");
        if (costPrice < 0) throw new ApiException(400, "Cost price must be 0 or greater.");

        List<Object> images = new ArrayList<>();
        for (Object img : Json.asList(body.get("images"))) {
            String s = String.valueOf(img).trim();
            if (!s.isEmpty()) images.add(s);
        }
        if (images.isEmpty()) {
            String single = Json.str(body, "image").trim();
            if (!single.isEmpty()) images.add(single);
        }
        if (images.isEmpty()) {
            images.add("/assets/products/sneaker-black-gold.jpg");
        }

        Map<String, Object> rawSizes = Json.asMap(body.get("sizes"));
        Map<String, Object> cleanSizes = new TreeMap<>(Comparator.comparing(StoreService::sizeSortKey));
        for (Map.Entry<String, Object> e : rawSizes.entrySet()) {
            String sz = e.getKey().trim();
            if (sz.isEmpty()) continue;
            long qty = 0;
            if (e.getValue() instanceof Number n) qty = n.longValue();
            else {
                try { qty = Long.parseLong(String.valueOf(e.getValue()).trim()); } catch (NumberFormatException ignored) {}
            }
            if (qty < 0) throw new ApiException(400, "Stock quantity for size " + sz + " cannot be negative.");
            cleanSizes.put(sz, qty);
        }
        if (cleanSizes.isEmpty()) {
            throw new ApiException(400, "Add at least one shoe size and stock quantity.");
        }

        return repo.write(store -> {
            boolean catExists = false;
            for (Object cObj : Json.asList(store.get("categories"))) {
                if (categoryId.equals(Json.str(Json.asMap(cObj), "id"))) {
                    catExists = true;
                    break;
                }
            }
            if (!catExists) throw new ApiException(400, "Selected category does not exist.");

            long threshold = Json.lng(Json.asMap(store.get("settings")), "lowStockThreshold", 3);
            List<Object> products = Json.asList(store.get("products"));
            String finalSku = sku.isEmpty() ? "WK-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase(Locale.ROOT) : sku;

            if (existingId != null) {
                for (Object pObj : products) {
                    Map<String, Object> p = Json.asMap(pObj);
                    if (existingId.equals(Json.str(p, "id"))) {
                        p.put("sku", finalSku);
                        p.put("name", name);
                        p.put("categoryId", categoryId);
                        p.put("brand", brand);
                        p.put("sellingPrice", sellingPrice);
                        p.put("costPrice", costPrice);
                        p.put("compareAtPrice", compareAtPrice);
                        p.put("color", color);
                        p.put("description", description);
                        p.put("images", images);
                        p.put("sizes", new LinkedHashMap<>(cleanSizes));
                        p.put("featured", featured);
                        p.put("active", active);
                        Map<String, Object> copy = new LinkedHashMap<>(p);
                        enrichStockFields(copy, threshold);
                        return copy;
                    }
                }
                throw new ApiException(404, "Product not found.");
            }

            Map<String, Object> p = new LinkedHashMap<>();
            p.put("id", "prod-" + UUID.randomUUID().toString().substring(0, 8));
            p.put("sku", finalSku);
            p.put("name", name);
            p.put("categoryId", categoryId);
            p.put("brand", brand);
            p.put("sellingPrice", sellingPrice);
            p.put("costPrice", costPrice);
            p.put("compareAtPrice", compareAtPrice);
            p.put("color", color);
            p.put("description", description);
            p.put("images", images);
            p.put("sizes", new LinkedHashMap<>(cleanSizes));
            p.put("featured", featured);
            p.put("active", active);
            p.put("createdAt", Instant.now().toString());
            products.add(0, p);

            Map<String, Object> copy = new LinkedHashMap<>(p);
            enrichStockFields(copy, threshold);
            return copy;
        });
    }

    public void deleteProduct(String id) {
        repo.write(store -> {
            List<Object> products = Json.asList(store.get("products"));
            boolean removed = products.removeIf(pObj -> id.equals(Json.str(Json.asMap(pObj), "id")));
            if (!removed) throw new ApiException(404, "Product not found.");
            return null;
        });
    }

    public Map<String, Object> updateInventorySizes(String productId, Map<String, Object> sizesInput) {
        Map<String, Object> clean = new TreeMap<>(Comparator.comparing(StoreService::sizeSortKey));
        for (Map.Entry<String, Object> e : sizesInput.entrySet()) {
            String sz = e.getKey().trim();
            if (sz.isEmpty()) continue;
            long qty = 0;
            if (e.getValue() instanceof Number n) qty = n.longValue();
            else {
                try { qty = Long.parseLong(String.valueOf(e.getValue()).trim()); } catch (NumberFormatException ignored) {}
            }
            if (qty < 0) throw new ApiException(400, "Stock quantity cannot be negative for size " + sz);
            clean.put(sz, qty);
        }
        if (clean.isEmpty()) throw new ApiException(400, "At least one size is required.");

        return repo.write(store -> {
            long threshold = Json.lng(Json.asMap(store.get("settings")), "lowStockThreshold", 3);
            for (Object pObj : Json.asList(store.get("products"))) {
                Map<String, Object> p = Json.asMap(pObj);
                if (productId.equals(Json.str(p, "id"))) {
                    p.put("sizes", new LinkedHashMap<>(clean));
                    Map<String, Object> copy = new LinkedHashMap<>(p);
                    enrichStockFields(copy, threshold);
                    return copy;
                }
            }
            throw new ApiException(404, "Product not found.");
        });
    }

    // ---------- Admin Orders ----------

    public List<Map<String, Object>> listOrdersAdmin(String statusFilter, String monthFilter, String search) {
        String st = statusFilter == null ? "" : statusFilter.trim().toUpperCase(Locale.ROOT);
        String mo = monthFilter == null ? "" : monthFilter.trim();
        String q = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);

        return repo.read(store -> {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Object oObj : Json.asList(store.get("orders"))) {
                Map<String, Object> o = Json.asMap(oObj);
                if (!st.isEmpty() && !"ALL".equals(st) && !st.equals(Json.str(o, "status"))) continue;
                if (!mo.isEmpty() && !"ALL".equals(mo) && !mo.equals(Json.str(o, "monthKey"))) continue;
                if (!q.isEmpty()) {
                    String hay = (Json.str(o, "orderNumber") + " " + Json.str(o, "customerName") + " "
                            + Json.str(o, "customerPhone") + " " + Json.str(o, "district") + " "
                            + Json.str(o, "city")).toLowerCase(Locale.ROOT);
                    if (!hay.contains(q)) continue;
                }
                out.add(new LinkedHashMap<>(o));
            }
            return out;
        });
    }

    public Map<String, Object> updateOrder(String orderId, Map<String, Object> body) {
        return repo.write(store -> {
            List<Object> orders = Json.asList(store.get("orders"));
            List<Object> products = Json.asList(store.get("products"));
            Map<String, Map<String, Object>> prodMap = new LinkedHashMap<>();
            for (Object pObj : products) {
                Map<String, Object> p = Json.asMap(pObj);
                prodMap.put(Json.str(p, "id"), p);
            }

            Map<String, Object> target = null;
            for (Object oObj : orders) {
                Map<String, Object> o = Json.asMap(oObj);
                if (orderId.equals(Json.str(o, "id"))) {
                    target = o;
                    break;
                }
            }
            if (target == null) throw new ApiException(404, "Order not found.");

            if (body.containsKey("status")) {
                String newStatus = Json.str(body, "status").trim().toUpperCase(Locale.ROOT);
                if (!VALID_STATUSES.contains(newStatus)) {
                    throw new ApiException(400, "Invalid order status: " + newStatus);
                }
                boolean wasDeducted = Json.bool(target, "stockDeducted", true);
                boolean willBeCancelled = "CANCELLED".equals(newStatus);

                if (willBeCancelled && wasDeducted) {
                    adjustStockForOrder(target, prodMap, +1);
                    target.put("stockDeducted", false);
                } else if (!willBeCancelled && !wasDeducted) {
                    // Verify sufficient stock before restoring order from CANCELLED.
                    for (Object itemObj : Json.asList(target.get("items"))) {
                        Map<String, Object> it = Json.asMap(itemObj);
                        Map<String, Object> p = prodMap.get(Json.str(it, "productId"));
                        if (p == null) {
                            throw new ApiException(409, "Cannot reactivate order: product " + Json.str(it, "productName") + " was deleted.");
                        }
                        String sz = Json.str(it, "size");
                        long qty = Json.lng(it, "qty", 0);
                        long avail = Json.lng(Json.asMap(p.get("sizes")), sz, 0);
                        if (avail < qty) {
                            throw new ApiException(409, "Insufficient stock for " + Json.str(it, "productName") + " (Size " + sz + ").");
                        }
                    }
                    adjustStockForOrder(target, prodMap, -1);
                    target.put("stockDeducted", true);
                }
                target.put("status", newStatus);
                if ("DELIVERED".equals(newStatus) && !body.containsKey("paymentStatus")) {
                    // Automatically mark COD delivered orders as paid unless explicitly set otherwise.
                    if ("COD".equals(Json.str(target, "paymentMethod"))) {
                        target.put("paymentStatus", "PAID");
                    }
                }
            }

            if (body.containsKey("paymentStatus")) {
                String ps = Json.str(body, "paymentStatus").trim().toUpperCase(Locale.ROOT);
                if (!VALID_PAYMENT_STATUSES.contains(ps)) {
                    throw new ApiException(400, "Invalid payment status: " + ps);
                }
                target.put("paymentStatus", ps);
            }
            if (body.containsKey("trackingNote")) {
                target.put("trackingNote", Json.str(body, "trackingNote").trim());
            }
            if (body.containsKey("notes")) {
                target.put("notes", Json.str(body, "notes").trim());
            }
            return new LinkedHashMap<>(target);
        });
    }

    public void deleteOrder(String orderId) {
        repo.write(store -> {
            List<Object> orders = Json.asList(store.get("orders"));
            Map<String, Map<String, Object>> prodMap = new LinkedHashMap<>();
            for (Object pObj : Json.asList(store.get("products"))) {
                Map<String, Object> p = Json.asMap(pObj);
                prodMap.put(Json.str(p, "id"), p);
            }

            Map<String, Object> target = null;
            for (Object oObj : orders) {
                Map<String, Object> o = Json.asMap(oObj);
                if (orderId.equals(Json.str(o, "id"))) {
                    target = o;
                    break;
                }
            }
            if (target == null) throw new ApiException(404, "Order not found.");

            if (Json.bool(target, "stockDeducted", false)) {
                adjustStockForOrder(target, prodMap, +1);
            }
            orders.remove(target);
            return null;
        });
    }

    private void adjustStockForOrder(Map<String, Object> order, Map<String, Map<String, Object>> prodMap, int sign) {
        for (Object itemObj : Json.asList(order.get("items"))) {
            Map<String, Object> it = Json.asMap(itemObj);
            Map<String, Object> p = prodMap.get(Json.str(it, "productId"));
            if (p == null) continue;
            Map<String, Object> sizes = Json.asMap(p.get("sizes"));
            String sz = Json.str(it, "size");
            long qty = Json.lng(it, "qty", 0);
            long cur = Json.lng(sizes, sz, 0);
            sizes.put(sz, Math.max(0, cur + (sign * qty)));
        }
    }

    // ---------- Admin Expenses ----------

    public List<Map<String, Object>> listExpenses(String monthFilter) {
        String mo = monthFilter == null ? "" : monthFilter.trim();
        return repo.read(store -> {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Object eObj : Json.asList(store.get("expenses"))) {
                Map<String, Object> e = Json.asMap(eObj);
                if (!mo.isEmpty() && !"ALL".equals(mo) && !mo.equals(Json.str(e, "monthKey"))) continue;
                out.add(new LinkedHashMap<>(e));
            }
            out.sort((a, b) -> Json.str(b, "date").compareTo(Json.str(a, "date")));
            return out;
        });
    }

    public Map<String, Object> createExpense(Map<String, Object> body) {
        String date = Json.str(body, "date").trim();
        String category = Json.str(body, "category", "Operations").trim();
        String description = Json.str(body, "description").trim();
        long amount = Json.lng(body, "amount", -1);

        if (date.length() < 7) {
            date = LocalDate.now(SL_ZONE).toString();
        }
        String monthKey = date.substring(0, 7);
        if (description.isBlank()) throw new ApiException(400, "Expense description is required.");
        if (amount <= 0) throw new ApiException(400, "Expense amount must be greater than 0.");

        Map<String, Object> exp = new LinkedHashMap<>();
        exp.put("id", "exp-" + UUID.randomUUID().toString().substring(0, 8));
        exp.put("date", date);
        exp.put("monthKey", monthKey);
        exp.put("category", category.isBlank() ? "Operations" : category);
        exp.put("description", description);
        exp.put("amount", amount);

        return repo.write(store -> {
            Json.asList(store.get("expenses")).add(0, exp);
            return new LinkedHashMap<>(exp);
        });
    }

    public void deleteExpense(String id) {
        repo.write(store -> {
            boolean removed = Json.asList(store.get("expenses"))
                    .removeIf(e -> id.equals(Json.str(Json.asMap(e), "id")));
            if (!removed) throw new ApiException(404, "Expense not found.");
            return null;
        });
    }

    // ---------- Admin Settings ----------

    public Map<String, Object> getSettingsAdmin() {
        return repo.read(store -> new LinkedHashMap<>(Json.asMap(store.get("settings"))));
    }

    public Map<String, Object> updateSettings(Map<String, Object> body) {
        return repo.write(store -> {
            Map<String, Object> s = Json.asMap(store.get("settings"));
            updateIfPresent(s, body, "shopName");
            updateIfPresent(s, body, "tagline");
            updateIfPresent(s, body, "email");
            updateIfPresent(s, body, "address");
            updateIfPresent(s, body, "bankDetails");
            updateIfPresent(s, body, "heroHeadline");
            updateIfPresent(s, body, "heroSubheadline");

            if (body.containsKey("whatsappLocal")) {
                String wa = Json.str(body, "whatsappLocal").trim();
                if (!wa.isEmpty()) {
                    s.put("whatsappLocal", wa);
                    s.put("whatsappIntl", normalizeLkPhoneIntl(wa));
                }
            }
            if (body.containsKey("colomboDeliveryFee")) {
                s.put("colomboDeliveryFee", Math.max(0, Json.lng(body, "colomboDeliveryFee", 350)));
            }
            if (body.containsKey("outstationDeliveryFee")) {
                s.put("outstationDeliveryFee", Math.max(0, Json.lng(body, "outstationDeliveryFee", 500)));
            }
            if (body.containsKey("freeDeliveryThreshold")) {
                s.put("freeDeliveryThreshold", Math.max(0, Json.lng(body, "freeDeliveryThreshold", 0)));
            }
            if (body.containsKey("lowStockThreshold")) {
                s.put("lowStockThreshold", Math.max(1, Json.lng(body, "lowStockThreshold", 3)));
            }
            return new LinkedHashMap<>(s);
        });
    }

    private static void updateIfPresent(Map<String, Object> target, Map<String, Object> src, String key) {
        if (src.containsKey(key)) {
            target.put(key, Json.str(src, key).trim());
        }
    }

    // ---------- Monthly Income Summary & Analytics ----------

    public Map<String, Object> getAnalytics(String requestedMonth) {
        return repo.read(store -> {
            Map<String, Object> settings = Json.asMap(store.get("settings"));
            long lowThreshold = Json.lng(settings, "lowStockThreshold", 3);
            List<Object> categories = Json.asList(store.get("categories"));
            List<Object> products = Json.asList(store.get("products"));
            List<Object> orders = Json.asList(store.get("orders"));
            List<Object> expenses = Json.asList(store.get("expenses"));

            Map<String, String> categoryNames = new LinkedHashMap<>();
            for (Object cObj : categories) {
                Map<String, Object> c = Json.asMap(cObj);
                categoryNames.put(Json.str(c, "id"), Json.str(c, "name"));
            }

            String currentMonth = LocalDate.now(SL_ZONE).format(DateTimeFormatter.ofPattern("yyyy-MM"));
            TreeSet<String> allMonths = new TreeSet<>();
            allMonths.add(currentMonth);
            for (Object oObj : orders) {
                String mk = Json.str(Json.asMap(oObj), "monthKey");
                if (!mk.isEmpty()) allMonths.add(mk);
            }
            for (Object eObj : expenses) {
                String mk = Json.str(Json.asMap(eObj), "monthKey");
                if (!mk.isEmpty()) allMonths.add(mk);
            }

            String selectedMonth = (requestedMonth == null || requestedMonth.isBlank())
                    ? currentMonth
                    : requestedMonth.trim();

            Map<String, Map<String, Object>> monthlyMap = new LinkedHashMap<>();
            for (String m : allMonths) {
                monthlyMap.put(m, emptyMonthBucket(m));
            }
            if (!"ALL".equals(selectedMonth) && !monthlyMap.containsKey(selectedMonth)) {
                monthlyMap.put(selectedMonth, emptyMonthBucket(selectedMonth));
            }

            for (Object oObj : orders) {
                Map<String, Object> o = Json.asMap(oObj);
                String mk = Json.str(o, "monthKey");
                Map<String, Object> b = monthlyMap.computeIfAbsent(mk, StoreService::emptyMonthBucket);
                String status = Json.str(o, "status");
                if ("CANCELLED".equals(status)) {
                    b.put("cancelledOrders", Json.lng(b, "cancelledOrders", 0) + 1);
                    continue;
                }
                b.put("ordersCount", Json.lng(b, "ordersCount", 0) + 1);
                if ("DELIVERED".equals(status)) {
                    b.put("deliveredOrders", Json.lng(b, "deliveredOrders", 0) + 1);
                }
                if ("PAID".equals(Json.str(o, "paymentStatus"))) {
                    b.put("paidOrders", Json.lng(b, "paidOrders", 0) + 1);
                }
                long units = 0;
                for (Object itObj : Json.asList(o.get("items"))) {
                    units += Json.lng(Json.asMap(itObj), "qty", 0);
                }
                b.put("unitsSold", Json.lng(b, "unitsSold", 0) + units);
                b.put("productRevenue", Json.lng(b, "productRevenue", 0) + Json.lng(o, "subtotal", 0));
                b.put("deliveryRevenue", Json.lng(b, "deliveryRevenue", 0) + Json.lng(o, "deliveryFee", 0));
                b.put("grossRevenue", Json.lng(b, "grossRevenue", 0) + Json.lng(o, "total", 0));
                b.put("cogs", Json.lng(b, "cogs", 0) + Json.lng(o, "totalCost", 0));
            }

            for (Object eObj : expenses) {
                Map<String, Object> e = Json.asMap(eObj);
                String mk = Json.str(e, "monthKey");
                Map<String, Object> b = monthlyMap.computeIfAbsent(mk, StoreService::emptyMonthBucket);
                b.put("expenses", Json.lng(b, "expenses", 0) + Json.lng(e, "amount", 0));
            }

            List<Map<String, Object>> monthlyHistory = new ArrayList<>();
            for (Map<String, Object> b : monthlyMap.values()) {
                finalizeMonthBucket(b);
                monthlyHistory.add(b);
            }

            // Selected period summary + daily & category breakdowns
            Map<String, Object> selectedSummary = emptyMonthBucket(selectedMonth);
            Map<String, Map<String, Object>> dailyMap = new TreeMap<>();
            Map<String, Map<String, Object>> catMap = new LinkedHashMap<>();
            Map<String, Map<String, Object>> topProdMap = new LinkedHashMap<>();

            long pendingCount = 0;
            long activeOrdersCount = 0;

            for (Object oObj : orders) {
                Map<String, Object> o = Json.asMap(oObj);
                String st = Json.str(o, "status");
                if ("PENDING".equals(st)) pendingCount++;
                if (!"DELIVERED".equals(st) && !"CANCELLED".equals(st)) activeOrdersCount++;

                String mk = Json.str(o, "monthKey");
                if (!"ALL".equals(selectedMonth) && !selectedMonth.equals(mk)) continue;

                if ("CANCELLED".equals(st)) {
                    selectedSummary.put("cancelledOrders", Json.lng(selectedSummary, "cancelledOrders", 0) + 1);
                    continue;
                }

                long subtotal = Json.lng(o, "subtotal", 0);
                long delivery = Json.lng(o, "deliveryFee", 0);
                long total = Json.lng(o, "total", 0);
                long cost = Json.lng(o, "totalCost", 0);

                selectedSummary.put("ordersCount", Json.lng(selectedSummary, "ordersCount", 0) + 1);
                if ("DELIVERED".equals(st)) {
                    selectedSummary.put("deliveredOrders", Json.lng(selectedSummary, "deliveredOrders", 0) + 1);
                }
                if ("PAID".equals(Json.str(o, "paymentStatus"))) {
                    selectedSummary.put("paidOrders", Json.lng(selectedSummary, "paidOrders", 0) + 1);
                }
                selectedSummary.put("productRevenue", Json.lng(selectedSummary, "productRevenue", 0) + subtotal);
                selectedSummary.put("deliveryRevenue", Json.lng(selectedSummary, "deliveryRevenue", 0) + delivery);
                selectedSummary.put("grossRevenue", Json.lng(selectedSummary, "grossRevenue", 0) + total);
                selectedSummary.put("cogs", Json.lng(selectedSummary, "cogs", 0) + cost);

                String createdAt = Json.str(o, "createdAt");
                String dayKey = createdAt.length() >= 10 ? createdAt.substring(0, 10) : mk + "-01";
                Map<String, Object> dayB = dailyMap.computeIfAbsent(dayKey, k -> {
                    Map<String, Object> d = new LinkedHashMap<>();
                    d.put("date", k);
                    d.put("orders", 0L);
                    d.put("units", 0L);
                    d.put("revenue", 0L);
                    d.put("cogs", 0L);
                    d.put("profit", 0L);
                    return d;
                });
                dayB.put("orders", Json.lng(dayB, "orders", 0) + 1);
                dayB.put("revenue", Json.lng(dayB, "revenue", 0) + total);
                dayB.put("cogs", Json.lng(dayB, "cogs", 0) + cost);
                dayB.put("profit", Json.lng(dayB, "revenue", 0) - Json.lng(dayB, "cogs", 0));

                long orderUnits = 0;
                for (Object itObj : Json.asList(o.get("items"))) {
                    Map<String, Object> it = Json.asMap(itObj);
                    long qty = Json.lng(it, "qty", 0);
                    long lineTotal = Json.lng(it, "lineTotal", 0);
                    long lineCost = Json.lng(it, "lineCost", 0);
                    orderUnits += qty;

                    String cid = Json.str(it, "categoryId");
                    Map<String, Object> cb = catMap.computeIfAbsent(cid, k -> {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("categoryId", k);
                        m.put("categoryName", categoryNames.getOrDefault(k, "Other"));
                        m.put("units", 0L);
                        m.put("revenue", 0L);
                        m.put("cogs", 0L);
                        m.put("profit", 0L);
                        return m;
                    });
                    cb.put("units", Json.lng(cb, "units", 0) + qty);
                    cb.put("revenue", Json.lng(cb, "revenue", 0) + lineTotal);
                    cb.put("cogs", Json.lng(cb, "cogs", 0) + lineCost);
                    cb.put("profit", Json.lng(cb, "revenue", 0) - Json.lng(cb, "cogs", 0));

                    String pid = Json.str(it, "productId");
                    Map<String, Object> tp = topProdMap.computeIfAbsent(pid, k -> {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("productId", k);
                        m.put("productName", Json.str(it, "productName"));
                        m.put("units", 0L);
                        m.put("revenue", 0L);
                        m.put("profit", 0L);
                        return m;
                    });
                    tp.put("units", Json.lng(tp, "units", 0) + qty);
                    tp.put("revenue", Json.lng(tp, "revenue", 0) + lineTotal);
                    tp.put("profit", Json.lng(tp, "profit", 0) + (lineTotal - lineCost));
                }
                selectedSummary.put("unitsSold", Json.lng(selectedSummary, "unitsSold", 0) + orderUnits);
                dayB.put("units", Json.lng(dayB, "units", 0) + orderUnits);
            }

            for (Object eObj : expenses) {
                Map<String, Object> e = Json.asMap(eObj);
                String mk = Json.str(e, "monthKey");
                if (!"ALL".equals(selectedMonth) && !selectedMonth.equals(mk)) continue;
                selectedSummary.put("expenses", Json.lng(selectedSummary, "expenses", 0) + Json.lng(e, "amount", 0));
            }
            finalizeMonthBucket(selectedSummary);

            List<Map<String, Object>> categoryBreakdown = new ArrayList<>(catMap.values());
            categoryBreakdown.sort((a, b) -> Long.compare(Json.lng(b, "revenue", 0), Json.lng(a, "revenue", 0)));

            List<Map<String, Object>> topProducts = new ArrayList<>(topProdMap.values());
            topProducts.sort((a, b) -> Long.compare(Json.lng(b, "revenue", 0), Json.lng(a, "revenue", 0)));
            if (topProducts.size() > 8) topProducts = new ArrayList<>(topProducts.subList(0, 8));

            // Global inventory valuation & alerts
            long totalUnitsInStock = 0;
            long totalCostVal = 0;
            long totalRetailVal = 0;
            long lowStockCount = 0;
            long outOfStockCount = 0;
            long activeProductsCount = 0;

            for (Object pObj : products) {
                Map<String, Object> p = Json.asMap(pObj);
                if (Json.bool(p, "active", true)) activeProductsCount++;
                long units = totalStock(Json.asMap(p.get("sizes")));
                totalUnitsInStock += units;
                totalCostVal += units * Json.lng(p, "costPrice", 0);
                totalRetailVal += units * Json.lng(p, "sellingPrice", 0);
                if (units == 0) outOfStockCount++;
                else if (units <= lowThreshold) lowStockCount++;
            }

            Map<String, Object> inventoryStats = new LinkedHashMap<>();
            inventoryStats.put("totalProducts", (long) products.size());
            inventoryStats.put("activeProducts", activeProductsCount);
            inventoryStats.put("totalUnitsInStock", totalUnitsInStock);
            inventoryStats.put("totalCostValue", totalCostVal);
            inventoryStats.put("totalRetailValue", totalRetailVal);
            inventoryStats.put("lowStockCount", lowStockCount);
            inventoryStats.put("outOfStockCount", outOfStockCount);
            inventoryStats.put("pendingOrdersCount", pendingCount);
            inventoryStats.put("activeOrdersCount", activeOrdersCount);

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("selectedMonth", selectedMonth);
            out.put("availableMonths", new ArrayList<>(allMonths));
            out.put("summary", selectedSummary);
            out.put("monthlyHistory", monthlyHistory);
            out.put("dailyBreakdown", new ArrayList<>(dailyMap.values()));
            out.put("categoryBreakdown", categoryBreakdown);
            out.put("topProducts", topProducts);
            out.put("inventoryStats", inventoryStats);
            return out;
        });
    }

    public String exportMonthlyCsv(String month) {
        String target = (month == null || month.isBlank()) ? "ALL" : month.trim();
        return repo.read(store -> {
            StringBuilder sb = new StringBuilder();
            // UTF-8 BOM for clean Excel opening
            sb.append('\uFEFF');
            sb.append("Order Number,Date,Month,Customer,Phone,District,Payment Method,Payment Status,Order Status,Items,Subtotal (Rs.),Delivery (Rs.),Total (Rs.),Product Cost (Rs.),Gross Profit (Rs.)\n");

            long sumSub = 0, sumDel = 0, sumTot = 0, sumCost = 0, sumProf = 0;
            for (Object oObj : Json.asList(store.get("orders"))) {
                Map<String, Object> o = Json.asMap(oObj);
                String mk = Json.str(o, "monthKey");
                if (!"ALL".equals(target) && !target.equals(mk)) continue;

                StringBuilder itemsDesc = new StringBuilder();
                for (Object itObj : Json.asList(o.get("items"))) {
                    Map<String, Object> it = Json.asMap(itObj);
                    if (itemsDesc.length() > 0) itemsDesc.append(" | ");
                    itemsDesc.append(Json.str(it, "productName"))
                            .append(" [Sz ").append(Json.str(it, "size")).append(" x").append(Json.lng(it, "qty", 1)).append("]");
                }

                String status = Json.str(o, "status");
                long sub = Json.lng(o, "subtotal", 0);
                long del = Json.lng(o, "deliveryFee", 0);
                long tot = Json.lng(o, "total", 0);
                long cost = Json.lng(o, "totalCost", 0);
                long prof = Json.lng(o, "grossProfit", 0);

                if (!"CANCELLED".equals(status)) {
                    sumSub += sub;
                    sumDel += del;
                    sumTot += tot;
                    sumCost += cost;
                    sumProf += prof;
                }

                sb.append(csvCell(Json.str(o, "orderNumber"))).append(',')
                        .append(csvCell(Json.str(o, "createdAt"))).append(',')
                        .append(csvCell(mk)).append(',')
                        .append(csvCell(Json.str(o, "customerName"))).append(',')
                        .append(csvCell(Json.str(o, "customerPhone"))).append(',')
                        .append(csvCell(Json.str(o, "district"))).append(',')
                        .append(csvCell(Json.str(o, "paymentMethod"))).append(',')
                        .append(csvCell(Json.str(o, "paymentStatus"))).append(',')
                        .append(csvCell(status)).append(',')
                        .append(csvCell(itemsDesc.toString())).append(',')
                        .append(sub).append(',')
                        .append(del).append(',')
                        .append(tot).append(',')
                        .append(cost).append(',')
                        .append(prof).append('\n');
            }
            sb.append('\n');
            sb.append("TOTAL (Excl. Cancelled),,,,,,,,,,").append(sumSub).append(',')
                    .append(sumDel).append(',').append(sumTot).append(',').append(sumCost).append(',').append(sumProf).append('\n');
            return sb.toString();
        });
    }

    // ---------- Helpers ----------

    private static Map<String, Object> emptyMonthBucket(String monthKey) {
        Map<String, Object> b = new LinkedHashMap<>();
        b.put("month", monthKey);
        b.put("ordersCount", 0L);
        b.put("cancelledOrders", 0L);
        b.put("deliveredOrders", 0L);
        b.put("paidOrders", 0L);
        b.put("unitsSold", 0L);
        b.put("productRevenue", 0L);
        b.put("deliveryRevenue", 0L);
        b.put("grossRevenue", 0L);
        b.put("cogs", 0L);
        b.put("grossProfit", 0L);
        b.put("expenses", 0L);
        b.put("netProfit", 0L);
        b.put("profitMarginPct", 0.0);
        return b;
    }

    private static void finalizeMonthBucket(Map<String, Object> b) {
        long prodRev = Json.lng(b, "productRevenue", 0);
        long grossRev = Json.lng(b, "grossRevenue", 0);
        long cogs = Json.lng(b, "cogs", 0);
        long expenses = Json.lng(b, "expenses", 0);
        long grossProfit = prodRev - cogs;
        long netProfit = grossRev - cogs - expenses;
        double margin = grossRev > 0 ? Math.round((netProfit * 1000.0) / grossRev) / 10.0 : 0.0;
        b.put("grossProfit", grossProfit);
        b.put("netProfit", netProfit);
        b.put("profitMarginPct", margin);
    }

    private static Map<String, Object> sanitizePublicProduct(Map<String, Object> p, long lowThreshold) {
        Map<String, Object> copy = new LinkedHashMap<>(p);
        copy.remove("costPrice");
        enrichStockFields(copy, lowThreshold);
        return copy;
    }

    private static Map<String, Object> sanitizePublicOrder(Map<String, Object> o) {
        Map<String, Object> copy = new LinkedHashMap<>(o);
        copy.remove("totalCost");
        copy.remove("grossProfit");
        List<Object> safeItems = new ArrayList<>();
        for (Object itObj : Json.asList(o.get("items"))) {
            Map<String, Object> it = new LinkedHashMap<>(Json.asMap(itObj));
            it.remove("unitCost");
            it.remove("lineCost");
            safeItems.add(it);
        }
        copy.put("items", safeItems);
        return copy;
    }

    private static void enrichStockFields(Map<String, Object> p, long lowThreshold) {
        long total = totalStock(Json.asMap(p.get("sizes")));
        p.put("totalStock", total);
        p.put("stockStatus", total == 0 ? "OUT_OF_STOCK" : (total <= lowThreshold ? "LOW_STOCK" : "IN_STOCK"));
    }

    private static long totalStock(Map<String, Object> sizes) {
        long sum = 0;
        for (Object v : sizes.values()) {
            if (v instanceof Number n) sum += n.longValue();
        }
        return sum;
    }

    private static long calculateDeliveryFee(Map<String, Object> settings, String district, long subtotal) {
        long freeThreshold = Json.lng(settings, "freeDeliveryThreshold", 0);
        if (freeThreshold > 0 && subtotal >= freeThreshold) {
            return 0L;
        }
        String d = district.trim().toLowerCase(Locale.ROOT);
        if ("colombo".equals(d) || "gampaha".equals(d)) {
            return Json.lng(settings, "colomboDeliveryFee", 350);
        }
        return Json.lng(settings, "outstationDeliveryFee", 500);
    }

    private static String buildOrderWhatsappMessage(Map<String, Object> settings, Map<String, Object> order) {
        String shopName = Json.str(settings, "shopName", "WK Shoes");
        StringBuilder sb = new StringBuilder();
        sb.append("*NEW ORDER - ").append(shopName.toUpperCase(Locale.ROOT)).append("*\n");
        sb.append("Order ID: *").append(Json.str(order, "orderNumber")).append("*\n");
        sb.append("--------------------------------\n");
        sb.append("*Customer:* ").append(Json.str(order, "customerName")).append("\n");
        sb.append("*Phone:* ").append(Json.str(order, "customerPhone")).append("\n");
        sb.append("*Address:* ").append(Json.str(order, "address")).append(", ")
                .append(Json.str(order, "city")).append(" (").append(Json.str(order, "district")).append(" District)\n");
        sb.append("*Payment:* ").append(formatPaymentMethod(Json.str(order, "paymentMethod"))).append("\n");
        sb.append("--------------------------------\n");
        sb.append("*Items Ordered:*\n");
        int idx = 1;
        for (Object itObj : Json.asList(order.get("items"))) {
            Map<String, Object> it = Json.asMap(itObj);
            sb.append(idx++).append(". ").append(Json.str(it, "productName"))
                    .append(" | Size: ").append(Json.str(it, "size"))
                    .append(" | Qty: ").append(Json.lng(it, "qty", 1))
                    .append(" - Rs. ").append(formatLkr(Json.lng(it, "lineTotal", 0))).append("\n");
        }
        sb.append("--------------------------------\n");
        sb.append("Subtotal: Rs. ").append(formatLkr(Json.lng(order, "subtotal", 0))).append("\n");
        long del = Json.lng(order, "deliveryFee", 0);
        sb.append("Delivery: ").append(del == 0 ? "FREE" : "Rs. " + formatLkr(del)).append("\n");
        sb.append("*Total Payable: Rs. ").append(formatLkr(Json.lng(order, "total", 0))).append("*\n");
        String notes = Json.str(order, "notes");
        if (!notes.isEmpty()) {
            sb.append("Note: ").append(notes).append("\n");
        }
        sb.append("\nPlease confirm my order. Thank you!");
        return sb.toString();
    }

    private static String formatPaymentMethod(String method) {
        return switch (method) {
            case "COD" -> "Cash on Delivery (COD)";
            case "BANK_TRANSFER" -> "Bank Transfer";
            case "WHATSAPP_PAY" -> "Confirm Payment via WhatsApp";
            default -> method;
        };
    }

    private static String formatLkr(long amount) {
        return String.format(Locale.US, "%,d", amount);
    }

    public static String normalizeLkPhoneIntl(String raw) {
        if (raw == null) return "94767462070";
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.startsWith("0") && digits.length() == 10) {
            return "94" + digits.substring(1);
        }
        if (digits.startsWith("94") && digits.length() == 11) {
            return digits;
        }
        if (digits.length() == 9 && digits.startsWith("7")) {
            return "94" + digits;
        }
        return digits.isEmpty() ? "94767462070" : digits;
    }

    private static boolean isValidLkPhone(String raw) {
        if (raw == null) return false;
        String digits = raw.replaceAll("[^0-9]", "");
        return (digits.length() == 10 && digits.startsWith("0"))
                || (digits.length() == 11 && digits.startsWith("94"))
                || (digits.length() == 9 && digits.startsWith("7"));
    }

    private static String phoneTail9(String raw) {
        if (raw == null) return "";
        String digits = raw.replaceAll("[^0-9]", "");
        return digits.length() >= 9 ? digits.substring(digits.length() - 9) : digits;
    }

    private static String slugify(String raw) {
        String s = raw.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-");
        return s.replaceAll("^-+|-+$", "");
    }

    private static String sizeSortKey(String s) {
        try {
            return String.format("%06.1f-%s", Double.parseDouble(s.trim()), s);
        } catch (NumberFormatException e) {
            return "999999-" + s;
        }
    }

    private static String csvCell(String val) {
        if (val == null) return "\"\"";
        String escaped = val.replace("\"", "\"\"");
        return "\"" + escaped + "\"";
    }
}
