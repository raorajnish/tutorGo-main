# TutorGO Production Deployment Guide (Nginx + PM2 + PostgreSQL)

This guide walks you through deploying TutorGO on an Ubuntu 22.04 / 24.04 VPS using **PM2**, **Nginx**, and **PostgreSQL**.

---

## Architecture Overview

```
                      Internet
                         │
                         ▼
             ┌─────────────────────────┐
             │       Nginx (80/443)    │
             └───────────┬─────────────┘
                         │
         ┌───────────────┴───────────────┐
         ▼                               ▼
  /api/*, /uploads/*                 /* (All pages)
┌──────────────────────┐        ┌──────────────────────┐
│  tutorgo-backend     │        │  tutorgo-frontend    │
│  (Node.js Port 4000) │        │  (Next.js Port 3000) │
└──────────┬───────────┘        └──────────────────────┘
           ▼
┌──────────────────────┐
│      PostgreSQL      │
│     (Port 5432)      │
└──────────────────────┘
```

Both backend and frontend processes are managed by **PM2**, which handles auto-restarts, zero-downtime reloads, and system boot startup.

---

## Step 1: Initial Server Setup

SSH into your server and run the setup script for your operating system:

### Option A: Rocky Linux 9 / 10 / RHEL / AlmaLinux
```bash
cd /var/www/tutorgo   # or your project directory
sudo bash deploy/setup-rocky.sh
```

### Option B: Ubuntu 22.04 / 24.04 LTS / Debian
```bash
cd /var/www/tutorgo   # or your project directory
sudo bash deploy/setup.sh
```

This installs:
- Node.js 20 LTS & npm
- PM2 process manager
- PostgreSQL database
- Nginx & Certbot SSL
- Configures firewall (firewalld / ufw) and SELinux (`httpd_can_network_connect`)

---

## Step 2: Configure PostgreSQL Database

Log in to postgres and create your database and user:

```bash
sudo -u postgres psql
```

Inside the PostgreSQL prompt:
```sql
CREATE DATABASE tutorgodb;
CREATE USER tutorgo_user WITH ENCRYPTED PASSWORD 'YourStrongPasswordHere';
GRANT ALL PRIVILEGES ON DATABASE tutorgodb TO tutorgo_user;
ALTER DATABASE tutorgodb OWNER TO tutorgo_user;
\q
```

---

## Step 3: Configure Environment Variables

### 3.1 Backend `.env`

Copy the example file:
```bash
cp backend/.env.example backend/.env
nano backend/.env
```

Set the required values:

1. **Database:**
   ```env
   DATABASE_URL="postgresql://tutorgo_user:YourStrongPasswordHere@127.0.0.1:5432/tutorgodb?schema=public"
   ```

2. **Secrets (Generate real 64-hex char keys):**
   Run this in terminal to generate random keys:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Paste the outputs into:
   ```env
   JWT_SECRET="<generated-random-32-byte-hex>"
   ENCRYPTION_KEY="<generated-random-32-byte-hex>"
   ```

3. **Frontend & Port:**
   ```env
   PORT=4000
   NODE_ENV=production
   FRONTEND_URL="https://yourdomain.com"
   ALLOW_LOCAL_UPLOADS=true
   ```

4. **SuperAdmin Credentials:**
   ```env
   SUPERADMIN_EMAIL="admin@yourdomain.com"
   SUPERADMIN_PASSWORD="YourAdminPassword123!"
   SUPERADMIN_NAME="Platform Admin"
   ```

### 3.2 Frontend `.env.local`

```bash
cp frontend/.env.example frontend/.env.local
nano frontend/.env.local
```

Set:
```env
NEXT_PUBLIC_API_URL="http://127.0.0.1:4000"
```

---

## Step 4: Seed Database (First Time Only)

Run Prisma migrations and initial seed data:

```bash
cd backend
npx prisma db push
npm run db:seed
cd ..
```

*(Optional: if using face recognition models, run `cd backend && npm run models:download && cd ..`)*

---

## Step 5: Build & Start Applications with PM2

Run the deployment script:

```bash
bash deploy/deploy.sh
```

Verify both processes are online:
```bash
pm2 status
pm2 logs
```

To make PM2 start automatically after server reboot:
```bash
pm2 startup
# (Run the exact sudo command printed by PM2)
pm2 save
```

---

## Step 6: Configure Nginx Reverse Proxy

### For Rocky Linux / RHEL:
1. Copy the configuration directly into `/etc/nginx/conf.d/`:
   ```bash
   sudo cp deploy/nginx-tutorgo.conf /etc/nginx/conf.d/tutorgo.conf
   ```
2. Open and replace `yourdomain.com` with your domain:
   ```bash
   sudo nano /etc/nginx/conf.d/tutorgo.conf
   ```
3. Ensure SELinux allows Nginx proxy network connections:
   ```bash
   sudo setsebool -P httpd_can_network_connect 1
   ```
4. Test and reload Nginx:
   ```bash
   sudo nginx -t
   sudo systemctl reload nginx
   ```

### For Ubuntu / Debian:
1. Copy configuration to `sites-available`:
   ```bash
   sudo cp deploy/nginx-tutorgo.conf /etc/nginx/sites-available/tutorgo.conf
   sudo nano /etc/nginx/sites-available/tutorgo.conf
   sudo ln -sf /etc/nginx/sites-available/tutorgo.conf /etc/nginx/sites-enabled/
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t
   sudo systemctl reload nginx
   ```

---

## Step 7: Enable SSL (HTTPS) with Certbot

Once your domain points to your server's IP address:

```bash
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

Certbot will configure SSL automatically and set up automatic certificate renewal.

---

## Helpful Maintenance Commands

| Task | Command |
|---|---|
| Deploy latest updates | `bash deploy/deploy.sh` |
| View live logs | `pm2 logs` |
| View backend logs only | `pm2 logs tutorgo-backend` |
| View frontend logs only | `pm2 logs tutorgo-frontend` |
| Restart both services | `pm2 restart deploy/ecosystem.config.cjs` |
| Stop services | `pm2 stop all` |
| Test Nginx config | `sudo nginx -t` |
| Reload Nginx | `sudo systemctl reload nginx` |
| Check database connection | `cd backend && npx prisma db pull` |
