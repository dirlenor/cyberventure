# Deploy บน VPS

Windows + pm2 + nginx: `pm2 start server/server.mjs --name cyberventure` แล้วใช้ deploy/nginx.conf

## Ubuntu/Debian

ต้องมี: VPS, โดเมน (หรือ subdomain) ที่ชี้ A record มาที่ IP ของ VPS, Node 20+

```bash
# 1. ติดตั้ง Node 20+ และ Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs caddy git

# 2. เอาโค้ดลง
sudo useradd -r -m -d /opt/cyber-venture cyber
# repo เป็น private: ใช้ deploy key หรือ token ของ GitHub ตอน clone
sudo -u cyber git clone https://github.com/dirlenor/cyberventure.git /opt/cyber-venture

# 3. ตั้งค่า (ไฟล์พวกนี้ไม่อยู่ใน git)
cd /opt/cyber-venture
sudo -u cyber tee server/supabase.json <<< '{ "url": "https://xxxx.supabase.co", "key": "sb_publishable_..." }'
sudo -u cyber node server/server.mjs adduser YOUR@gmail.com --lead

# 4. รันค้างไว้ + HTTPS
sudo cp deploy/cyber-venture.service /etc/systemd/system/ && sudo systemctl enable --now cyber-venture
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # แก้ cyber.example.com เป็นโดเมนจริงก่อน
sudo systemctl reload caddy
```

อัปเดตเวอร์ชันใหม่: `cd /opt/cyber-venture && sudo -u cyber git pull && sudo systemctl restart cyber-venture`

ย้ายสมาชิกจากเครื่องเดิม: copy `server/users.json` และ `server/settings.json` ไปไว้ที่เดียวกันบน VPS

## หลัง deploy (ใช้โดเมนจริงแทน cyber.example.com)
- **Supabase** → Authentication → URL Configuration: Site URL `https://cyber.example.com`, Redirect URLs เพิ่ม `https://cyber.example.com/app/`
- **Google Cloud** → Clients → Cyber Venture Web: Authorized JavaScript origins เพิ่ม `https://cyber.example.com`
- **Google Cloud** → Branding: Home page `https://cyber.example.com/app/`, Privacy policy `https://cyber.example.com/app/privacy.html`, Authorized domain `example.com` → Save
- **Google Cloud** → Audience → Publish app
