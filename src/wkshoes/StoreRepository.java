package wkshoes;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.function.Function;

/**
 * Thread-safe JSON-backed repository with atomic file persistence and initial store seeding.
 */
public final class StoreRepository {

    private final Path dataFile;
    private final ReentrantReadWriteLock lock = new ReentrantReadWriteLock();
    private Map<String, Object> store;

    public StoreRepository(Path dataFile) {
        this.dataFile = dataFile;
        loadOrSeed();
    }

    public <T> T read(Function<Map<String, Object>, T> action) {
        lock.readLock().lock();
        try {
            return action.apply(store);
        } finally {
            lock.readLock().unlock();
        }
    }

    public <T> T write(Function<Map<String, Object>, T> action) {
        lock.writeLock().lock();
        try {
            T result = action.apply(store);
            saveUnlocked();
            return result;
        } finally {
            lock.writeLock().unlock();
        }
    }

    private void loadOrSeed() {
        lock.writeLock().lock();
        try {
            if (Files.exists(dataFile)) {
                String raw = Files.readString(dataFile, StandardCharsets.UTF_8);
                if (!raw.isBlank()) {
                    this.store = Json.parseObject(raw);
                    ensureSchema();
                    return;
                }
            }
            this.store = createSeedData();
            saveUnlocked();
        } catch (IOException e) {
            throw new IllegalStateException("Failed to initialize store repository at " + dataFile, e);
        } finally {
            lock.writeLock().unlock();
        }
    }

    private void ensureSchema() {
        store.putIfAbsent("settings", new LinkedHashMap<>());
        store.putIfAbsent("admin", new LinkedHashMap<>());
        store.putIfAbsent("categories", new ArrayList<>());
        store.putIfAbsent("products", new ArrayList<>());
        store.putIfAbsent("orders", new ArrayList<>());
        store.putIfAbsent("expenses", new ArrayList<>());
        store.putIfAbsent("orderSeq", 10L);
    }

    private void saveUnlocked() {
        try {
            Path parent = dataFile.getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
            String json = Json.stringify(store, true);
            Path tmp = dataFile.resolveSibling(dataFile.getFileName() + ".tmp");
            Files.writeString(tmp, json, StandardCharsets.UTF_8);
            try {
                Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException ex) {
                Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            throw new IllegalStateException("Failed to save store data", e);
        }
    }

    private Map<String, Object> createSeedData() {
        Map<String, Object> root = new LinkedHashMap<>();

        Map<String, Object> settings = new LinkedHashMap<>();
        settings.put("shopName", "WK Shoes");
        settings.put("tagline", "Step Into Precision — Sri Lanka's Online Footwear Destination");
        settings.put("whatsappLocal", "0767462070");
        settings.put("whatsappIntl", "94767462070");
        settings.put("email", "orders@wkshoes.lk");
        settings.put("address", "No. 142, Galle Road, Colombo 03, Sri Lanka");
        settings.put("currency", "Rs.");
        settings.put("colomboDeliveryFee", 350L);
        settings.put("outstationDeliveryFee", 500L);
        settings.put("freeDeliveryThreshold", 18000L);
        settings.put("lowStockThreshold", 3L);
        settings.put("bankDetails", "Commercial Bank | Acc: 8004512890 | Name: WK Shoes | Branch: Kollupitiya");
        settings.put("heroHeadline", "Built for Every Stride Across Sri Lanka");
        settings.put("heroSubheadline", "Discover curated sneakers, handcrafted leather formal shoes, and daily essentials with Cash on Delivery & instant WhatsApp ordering.");
        root.put("settings", settings);

        Map<String, Object> admin = new LinkedHashMap<>();
        admin.put("username", "admin");
        admin.put("passwordHash", Security.hashPassword("wkshoes2026"));
        admin.put("mustChangePassword", true);
        admin.put("sessionSecret", Security.generateSecretKey());
        admin.put("sessionVersion", 1L);
        root.put("admin", admin);

        List<Object> categories = new ArrayList<>();
        categories.add(category("cat-running", "Running & Sport", "running-sport", "High-energy athletic trainers built for speed and comfort.", 1, true));
        categories.add(category("cat-sneakers", "Men's Sneakers", "mens-sneakers", "Crisp everyday street & court classics.", 2, true));
        categories.add(category("cat-formal", "Formal & Office", "formal-office", "Refined leather Oxfords and workwear essentials.", 3, true));
        categories.add(category("cat-loafers", "Casual & Loafers", "casual-loafers", "Breathable suede slip-ons and smart casual pairs.", 4, true));
        categories.add(category("cat-women", "Women's Footwear", "womens-footwear", "Modern lifestyle silhouettes with cushioned comfort.", 5, true));
        categories.add(category("cat-slides", "Slides & Sandals", "slides-sandals", "Ultra-light comfort slides for daily wear.", 6, true));
        root.put("categories", categories);

        List<Object> products = new ArrayList<>();
        products.add(product(
                "prod-wk-apex",
                "WK-RUN-01",
                "WK Apex Velocity Runner",
                "cat-running",
                "WK Performance",
                12500L,
                7800L,
                14900L,
                "Obsidian Black / Gold",
                "Engineered dual-density mesh upper with responsive gold-trimmed midsole cushioning designed for Sri Lankan roads and gym sessions.",
                "/assets/products/sneaker-black-gold.jpg",
                sizes(new Object[][]{{"40", 4}, {"41", 6}, {"42", 5}, {"43", 4}, {"44", 3}}),
                true,
                true,
                "2026-11-10T09:00:00Z"));
        products.add(product(
                "prod-wk-court",
                "WK-SNK-02",
                "WK Urban Court Low",
                "cat-sneakers",
                "WK Originals",
                9800L,
                6100L,
                11500L,
                "Crisp White / Tan",
                "Clean full-grain synthetic leather low-top court sneaker with stitched cupsole and padded collar for effortless everyday pairing.",
                "/assets/products/sneaker-white-court.jpg",
                sizes(new Object[][]{{"39", 3}, {"40", 5}, {"41", 8}, {"42", 6}, {"43", 4}, {"44", 2}}),
                true,
                true,
                "2026-11-12T10:30:00Z"));
        products.add(product(
                "prod-wk-oxford",
                "WK-FRM-03",
                "Colombo Heritage Leather Oxford",
                "cat-formal",
                "WK Reserve",
                15900L,
                9500L,
                18500L,
                "Espresso Brown",
                "Hand-finished genuine leather Oxford with cushioned arch insole, anti-slip rubber-injected sole, and tailored formal profile.",
                "/assets/products/formal-brown-oxford.jpg",
                sizes(new Object[][]{{"40", 3}, {"41", 4}, {"42", 5}, {"43", 3}, {"44", 2}}),
                true,
                true,
                "2026-11-14T11:00:00Z"));
        products.add(product(
                "prod-wk-loafer",
                "WK-LOF-04",
                "Galle Suede Penny Loafer",
                "cat-loafers",
                "WK Reserve",
                11200L,
                6900L,
                12800L,
                "Midnight Navy",
                "Soft brushed navy suede loafer featuring hand-stitched apron toe and flexible lightweight outsole for smart-casual occasions.",
                "/assets/products/loafer-suede-navy.jpg",
                sizes(new Object[][]{{"40", 4}, {"41", 5}, {"42", 4}, {"43", 2}, {"44", 1}}),
                false,
                true,
                "2026-11-18T14:00:00Z"));
        products.add(product(
                "prod-wk-aura",
                "WK-WMN-05",
                "Aura Cloud Lifestyle Trainer",
                "cat-women",
                "WK Women",
                10500L,
                6400L,
                12200L,
                "Cream Beige / Rose Gold",
                "Sculpted lightweight lifestyle sneaker in warm neutral tones with memory-foam footbed for all-day walking comfort.",
                "/assets/products/women-beige-trainer.jpg",
                sizes(new Object[][]{{"36", 4}, {"37", 6}, {"38", 5}, {"39", 4}, {"40", 3}}),
                true,
                true,
                "2026-11-20T09:30:00Z"));
        products.add(product(
                "prod-wk-slide",
                "WK-SLD-06",
                "WK Lounge Recovery Slide",
                "cat-slides",
                "WK Essentials",
                3900L,
                2100L,
                4800L,
                "Charcoal / Gold",
                "Contoured EVA recovery slide with matte textured strap and subtle gold accent. Water-resistant and ultra-cushioned.",
                "/assets/products/slide-charcoal-gold.jpg",
                sizes(new Object[][]{{"39", 5}, {"40", 7}, {"41", 9}, {"42", 8}, {"43", 5}, {"44", 4}}),
                false,
                true,
                "2026-11-22T15:00:00Z"));
        root.put("products", products);

        List<Object> orders = new ArrayList<>();
        orders.add(sampleOrder(
                "ord-1001", "WK-20261118-0001", "2026-11-18T11:25:00Z", "2026-11",
                "Kavinda Perera", "0771234567", "No. 45, Baseline Road", "Colombo 09", "Colombo",
                "COD", "DELIVERED", "PAID",
                List.of(orderItem("prod-wk-apex", "WK Apex Velocity Runner", "WK-RUN-01", "cat-running", "42", 1, 12500L, 7800L, "/assets/products/sneaker-black-gold.jpg")),
                350L, "Sample starter order (Colombo delivery)"));
        orders.add(sampleOrder(
                "ord-1002", "WK-20261126-0002", "2026-11-26T16:40:00Z", "2026-11",
                "Dilani Fernando", "0714567890", "No. 18, Peradeniya Road", "Kandy", "Kandy",
                "BANK_TRANSFER", "DELIVERED", "PAID",
                List.of(
                        orderItem("prod-wk-aura", "Aura Cloud Lifestyle Trainer", "WK-WMN-05", "cat-women", "38", 1, 10500L, 6400L, "/assets/products/women-beige-trainer.jpg"),
                        orderItem("prod-wk-slide", "WK Lounge Recovery Slide", "WK-SLD-06", "cat-slides", "39", 1, 3900L, 2100L, "/assets/products/slide-charcoal-gold.jpg")
                ),
                500L, "Sample starter order (Kandy delivery)"));
        orders.add(sampleOrder(
                "ord-1003", "WK-20261206-0003", "2026-12-06T10:15:00Z", "2026-12",
                "Nishantha Silva", "0768899112", "No. 112, Negombo Road", "Wattala", "Gampaha",
                "COD", "DELIVERED", "PAID",
                List.of(
                        orderItem("prod-wk-oxford", "Colombo Heritage Leather Oxford", "WK-FRM-03", "cat-formal", "42", 1, 15900L, 9500L, "/assets/products/formal-brown-oxford.jpg"),
                        orderItem("prod-wk-court", "WK Urban Court Low", "WK-SNK-02", "cat-sneakers", "42", 1, 9800L, 6100L, "/assets/products/sneaker-white-court.jpg")
                ),
                0L, "Sample starter order (Free delivery applied)"));
        orders.add(sampleOrder(
                "ord-1004", "WK-20261214-0004", "2026-12-14T14:20:00Z", "2026-12",
                "Tharindu Jayasinghe", "0752345678", "No. 88, Wakwella Road", "Galle", "Galle",
                "COD", "CONFIRMED", "UNPAID",
                List.of(orderItem("prod-wk-loafer", "Galle Suede Penny Loafer", "WK-LOF-04", "cat-loafers", "41", 1, 11200L, 6900L, "/assets/products/loafer-suede-navy.jpg")),
                500L, "Sample starter order (Confirmed via WhatsApp)"));
        root.put("orders", orders);

        List<Object> expenses = new ArrayList<>();
        expenses.add(expense("exp-1001", "2026-11-28", "2026-11", "Marketing & Ads", "Instagram & Facebook footwear boost", 3500L));
        expenses.add(expense("exp-1002", "2026-11-29", "2026-11", "Packaging", "WK Shoes branded boxes & courier bags", 1800L));
        expenses.add(expense("exp-1003", "2026-12-10", "2026-12", "Marketing & Ads", "December holiday collection TikTok promo", 4200L));
        root.put("expenses", expenses);

        root.put("orderSeq", 5L);
        return root;
    }

    private static Map<String, Object> category(String id, String name, String slug, String description, long sortOrder, boolean active) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("name", name);
        m.put("slug", slug);
        m.put("description", description);
        m.put("sortOrder", sortOrder);
        m.put("active", active);
        return m;
    }

    private static Map<String, Object> sizes(Object[][] pairs) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (Object[] p : pairs) {
            m.put(String.valueOf(p[0]), ((Number) p[1]).longValue());
        }
        return m;
    }

    private static Map<String, Object> product(
            String id, String sku, String name, String categoryId, String brand,
            long sellingPrice, long costPrice, long compareAtPrice, String color,
            String description, String primaryImage, Map<String, Object> sizeStock,
            boolean featured, boolean active, String createdAt) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("sku", sku);
        m.put("name", name);
        m.put("categoryId", categoryId);
        m.put("brand", brand);
        m.put("sellingPrice", sellingPrice);
        m.put("costPrice", costPrice);
        m.put("compareAtPrice", compareAtPrice);
        m.put("color", color);
        m.put("description", description);
        List<Object> imgs = new ArrayList<>();
        imgs.add(primaryImage);
        m.put("images", imgs);
        m.put("sizes", sizeStock);
        m.put("featured", featured);
        m.put("active", active);
        m.put("createdAt", createdAt);
        return m;
    }

    private static Map<String, Object> orderItem(
            String productId, String name, String sku, String categoryId,
            String size, long qty, long unitPrice, long unitCost, String image) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("productId", productId);
        m.put("productName", name);
        m.put("sku", sku);
        m.put("categoryId", categoryId);
        m.put("size", size);
        m.put("qty", qty);
        m.put("unitPrice", unitPrice);
        m.put("unitCost", unitCost);
        m.put("lineTotal", unitPrice * qty);
        m.put("lineCost", unitCost * qty);
        m.put("image", image);
        return m;
    }

    private static Map<String, Object> sampleOrder(
            String id, String orderNumber, String createdAt, String monthKey,
            String customerName, String customerPhone, String address, String city, String district,
            String paymentMethod, String status, String paymentStatus,
            List<Map<String, Object>> items, long deliveryFee, String notes) {
        long subtotal = 0;
        long totalCost = 0;
        for (Map<String, Object> it : items) {
            subtotal += Json.lng(it, "lineTotal", 0);
            totalCost += Json.lng(it, "lineCost", 0);
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("orderNumber", orderNumber);
        m.put("createdAt", createdAt);
        m.put("monthKey", monthKey);
        m.put("customerName", customerName);
        m.put("customerPhone", customerPhone);
        m.put("customerWhatsappIntl", StoreService.normalizeLkPhoneIntl(customerPhone));
        m.put("address", address);
        m.put("city", city);
        m.put("district", district);
        m.put("paymentMethod", paymentMethod);
        m.put("status", status);
        m.put("paymentStatus", paymentStatus);
        m.put("items", new ArrayList<Object>(items));
        m.put("subtotal", subtotal);
        m.put("deliveryFee", deliveryFee);
        m.put("total", subtotal + deliveryFee);
        m.put("totalCost", totalCost);
        m.put("grossProfit", subtotal - totalCost);
        m.put("stockDeducted", !"CANCELLED".equals(status));
        m.put("notes", notes);
        m.put("trackingNote", "");
        return m;
    }

    private static Map<String, Object> expense(String id, String date, String monthKey, String category, String description, long amount) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("date", date);
        m.put("monthKey", monthKey);
        m.put("category", category);
        m.put("description", description);
        m.put("amount", amount);
        return m;
    }
}
