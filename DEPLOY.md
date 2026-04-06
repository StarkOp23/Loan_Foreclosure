# 🚀 Deploy to Render — Step by Step

This project deploys **both frontend and backend** as a single service on Render.
The Express backend serves the React UI from the `public/` folder.

---

## Project Structure

```
loan-foreclosure-service/
├── app.js                  ← Express server (serves API + frontend)
├── package.json
├── render.yaml             ← Render deployment config
├── .gitignore
├── public/
│   └── index.html          ← Frontend UI (served by Express)
├── engine/
│   ├── LoanEngine.js
│   └── OfferEngine.js
├── routes/
│   ├── loans.js
│   ├── emi.js
│   ├── foreclosure.js
│   ├── statement.js
│   ├── servicerequest.js
│   └── offers.js
├── store/
│   ├── LoanStore.js
│   └── SRStore.js
└── middleware/
    ├── errorHandler.js
    └── validators.js
```

---

## Step 1 — Push to GitHub

You need a GitHub account and Git installed.

```bash
# 1. Create a new repository on github.com (name it: loan-foreclosure-service)
#    → Click New → name it → Create (keep it public or private, both work)

# 2. In your project folder, open terminal and run:
git init
git add .
git commit -m "Initial commit — Loan Foreclosure Service"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/loan-foreclosure-service.git
git push -u origin main
```

---

## Step 2 — Deploy on Render

### Option A — Automatic (recommended)

1. Go to **https://render.com** and sign up / log in (free)
2. Click **"New +"** → **"Web Service"**
3. Click **"Connect a repository"** → connect your GitHub account
4. Select your `loan-foreclosure-service` repository
5. Render will auto-detect the `render.yaml` file and fill everything in
6. Click **"Create Web Service"**
7. Wait 2–3 minutes for the build to complete
8. Your app is live at: `https://loan-foreclosure-service.onrender.com`

### Option B — Manual (if render.yaml not detected)

Fill these fields manually on Render:

| Field | Value |
|-------|-------|
| **Name** | loan-foreclosure-service |
| **Region** | Singapore (closest to India) |
| **Branch** | main |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Plan** | Free |

Environment Variables (click "Add Environment Variable"):

| Key | Value |
|-----|-------|
| `NODE_ENV` | `production` |
| `PORT` | `3000` |

---

## Step 3 — Verify Deployment

Once deployed, your URLs will be:

```
🌐 Frontend:  https://loan-foreclosure-service.onrender.com
💚 Health:    https://loan-foreclosure-service.onrender.com/health
📋 API Base:  https://loan-foreclosure-service.onrender.com/api/v1

# Test endpoints:
GET  https://loan-foreclosure-service.onrender.com/api/v1/loans
GET  https://loan-foreclosure-service.onrender.com/api/v1/foreclosure/details/LN-2024-00001
GET  https://loan-foreclosure-service.onrender.com/api/v1/offers/LN-2024-00001
POST https://loan-foreclosure-service.onrender.com/api/v1/sr/create
     Body: { "query": "I want to foreclose my loan" }
```

---

## Step 4 — Use in Oracle CX

Update your Oracle CX REST connectors to point to:
```
https://loan-foreclosure-service.onrender.com/api/v1
```

---

## ⚠️ Render Free Tier Notes

- **Spins down after 15 minutes of inactivity** — first request after sleep takes ~30 seconds
- **Data resets on every deploy** (in-memory store) — for production, add a database
- **750 free hours/month** — enough for one always-on service
- To keep it awake, use a free uptime monitor like **UptimeRobot** (https://uptimerobot.com):
  - Monitor Type: HTTP(s)
  - URL: `https://loan-foreclosure-service.onrender.com/health`
  - Interval: Every 5 minutes

---

## Adding a Database (Production)

When ready to persist data, swap the in-memory stores for:
- **MongoDB Atlas** (free tier available) — add `mongoose` package
- **Render PostgreSQL** (free tier available) — add `pg` package
- **Oracle Autonomous Database** — natural fit for Oracle CX

---

## Redeploy After Changes

```bash
git add .
git commit -m "your change description"
git push
```

Render auto-deploys on every push to `main`. ✅
