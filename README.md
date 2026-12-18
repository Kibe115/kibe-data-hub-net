# Kibe Data Hub

Packages: 200 GB for KSh 500/month, 50 GB for KSh 150/month.
Click a package -> customer enters phone -> M-Pesa STK Push prompt -> money goes to the owner's M-Pesa Till/Paybill.

## Run
    npm install
    cp .env.example .env     # fill in
    npm start                # http://localhost:3000
Without Daraja keys it runs in DEMO mode (simulated payment, no money moves).
Owner orders page: /admin.html (uses ADMIN_TOKEN).

## Go live (important)
1. Register at https://developer.safaricom.co.ke and create an app (Lipa na M-Pesa Online).
2. M-Pesa STK Push can only pay into a Till or Paybill, NOT a personal phone number.
   Kevin Kibet should get a Buy Goods Till (Lipa na M-Pesa) linked to 0111308515
   from Safaricom/M-Pesa agent, then request Go-Live to get the production passkey.
3. Set MPESA_ENV=production, MPESA_PARTY_B=<till>, MPESA_SHORTCODE=<store/head office number>, passkey, keys.
4. MPESA_CALLBACK_URL must be a public HTTPS URL (host on Render/Railway/VPS; use ngrok for testing).
