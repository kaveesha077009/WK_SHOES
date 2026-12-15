# WK Shoes — Online Shoe Store (Sri Lanka)

Full-stack e-commerce storefront and admin management system for **WK Shoes** (Sri Lanka), connected directly to WhatsApp **0767462070** (`+94 76 746 2070`).

## Quick Start (Windows)

Double-click **`start-wk-shoes.bat`**, or run in terminal:

```powershell
javac -encoding UTF-8 -d out src\wkshoes\Json.java src\wkshoes\Security.java src\wkshoes\StoreRepository.java src\wkshoes\StoreService.java src\wkshoes\Server.java
java -cp out wkshoes.Server 8090
```

- **Storefront:** http://localhost:8090
- **Admin Portal:** http://localhost:8090/admin
- **Default Admin Login:** Username `admin` / Password `wkshoes2026` (change it immediately inside **Store Settings & Login**).

## Features

- **Customer Storefront (`/`)**
  - WK Shoes logo & black/gold brand identity
  - Category filtering, search, size filter, price filter & sort
  - Product detail modal with size-by-size live stock availability
  - Shopping bag drawer with free delivery threshold progress
  - Sri Lanka 25-district checkout (Cash on Delivery, Bank Transfer, WhatsApp confirmation)
  - Direct WhatsApp order handoff to `0767462070` (`https://wa.me/94767462070`)
  - Live Order Tracking (`Order Number + Phone`)
- **Admin Portal (`/admin`)**
  - Secure PBKDF2 password hashing + signed `HttpOnly` cookie sessions
  - **Dashboard & Monthly Income Summary:** Gross revenue, product cost (COGS), gross profit, operating expenses, net monthly profit & margin %, interactive SVG charts, category breakdown, top products, and downloadable Excel CSV report
  - **Orders Management:** Status workflow (`PENDING` -> `CONFIRMED` -> `PACKED` -> `DISPATCHED` -> `DELIVERED` / `CANCELLED` with automatic stock restore on cancel), payment status (`PAID` / `UNPAID`), courier tracking notes, printable packing slip, and one-click customer WhatsApp follow-up
  - **Products & Categories:** Full Add / Edit / Delete CRUD, image upload (`public/uploads/`) or URL, size & stock matrix
  - **Inventory Control:** Live stock valuation & inline size-by-size stock adjustments
  - **Store Settings:** Update WhatsApp number, Colombo/outstation delivery rates, free delivery threshold, bank details, and admin login credentials
