import os
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    PageBreak,
    KeepTogether,
    HRFlowable,
)
from reportlab.pdfgen import canvas

class NumberedCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, page_count):
        self.saveState()
        self.setFont("Helvetica", 8)
        self.setFillColor(colors.HexColor("#64748b"))

        # Header (pages > 1)
        if self._pageNumber > 1:
            self.drawString(54, letter[1] - 36, "TutorGO Production Infrastructure — VPS Hardening Guide")
            self.drawRightString(letter[0] - 54, letter[1] - 36, "Rocky Linux 9/10 & Ubuntu")
            self.setStrokeColor(colors.HexColor("#e2e8f0"))
            self.setLineWidth(0.5)
            self.line(54, letter[1] - 42, letter[0] - 54, letter[1] - 42)

        # Footer (all pages)
        self.setStrokeColor(colors.HexColor("#e2e8f0"))
        self.setLineWidth(0.5)
        self.line(54, 45, letter[0] - 54, 45)
        self.drawString(54, 32, "Confidential — Security & Deployment Operations Reference")
        self.drawRightString(letter[0] - 54, 32, f"Page {self._pageNumber} of {page_count}")
        self.restoreState()

def build_pdf(filename="deploy/VPS_Server_Hardening_Guide.pdf"):
    doc = SimpleDocTemplate(
        filename,
        pagesize=letter,
        leftMargin=54,
        rightMargin=54,
        topMargin=54,
        bottomMargin=54,
    )

    styles = getSampleStyleSheet()

    # Custom styles
    primary_color = colors.HexColor("#0f172a") # Slate 900
    brand_blue = colors.HexColor("#2563eb")    # Blue 600
    dark_gray = colors.HexColor("#334155")     # Slate 700
    bg_code = colors.HexColor("#f8fafc")       # Slate 50
    border_color = colors.HexColor("#e2e8f0")  # Slate 200

    title_style = ParagraphStyle(
        "DocTitle",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=24,
        leading=28,
        textColor=primary_color,
        spaceAfter=6,
    )

    subtitle_style = ParagraphStyle(
        "DocSubtitle",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=11,
        leading=15,
        textColor=brand_blue,
        spaceAfter=14,
    )

    h1_style = ParagraphStyle(
        "DocH1",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=14,
        leading=18,
        textColor=primary_color,
        spaceBefore=14,
        spaceAfter=6,
    )

    h2_style = ParagraphStyle(
        "DocH2",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=11,
        leading=14,
        textColor=brand_blue,
        spaceBefore=10,
        spaceAfter=4,
    )

    body_style = ParagraphStyle(
        "DocBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13.5,
        textColor=dark_gray,
        spaceAfter=6,
    )

    bullet_style = ParagraphStyle(
        "DocBullet",
        parent=body_style,
        leftIndent=14,
        firstLineIndent=-10,
        spaceAfter=3,
    )

    code_style = ParagraphStyle(
        "DocCode",
        parent=styles["Normal"],
        fontName="Courier",
        fontSize=8,
        leading=10.5,
        textColor=colors.HexColor("#0f172a"),
        backColor=bg_code,
        borderColor=border_color,
        borderWidth=0.5,
        borderPadding=5,
        spaceBefore=4,
        spaceAfter=6,
    )

    story = []

    # Title Banner
    story.append(Paragraph("Production VPS & Server Hardening Guide", title_style))
    story.append(Paragraph("Security Architecture & Blueprint for Rocky Linux 9/10, RHEL & Ubuntu", subtitle_style))
    story.append(HRFlowable(width="100%", thickness=1.5, color=brand_blue, spaceAfter=12))

    story.append(Paragraph(
        "This guide outlines mandatory security hardening protocols to protect your production application from "
        "unauthorized access, automated bots, network sniffing, brute-force intrusions, and data leaks. "
        "Each section includes executable commands tailored specifically for <b>Rocky Linux / RHEL</b> and <b>Ubuntu</b>.",
        body_style
    ))

    # Security Checklist Table
    story.append(Spacer(1, 4))
    story.append(Paragraph("<b>Hardening Checklist Overview</b>", h2_style))
    
    checklist_data = [
        ["Layer", "Security Control", "Target Status"],
        ["SSH & Access", "Root login & Password authentication disabled", "ED25519 Keys Only"],
        ["Firewall", "firewalld (Rocky) / ufw (Ubuntu) locked down", "Ports 22/custom, 80, 443 only"],
        ["SELinux", "Enforcing mode active with httpd network proxy enabled", "Enforcing (Not Disabled)"],
        ["Intrusion Guard", "Fail2Ban active on SSH and Nginx endpoints", "Active & Jailing"],
        ["PostgreSQL", "Localhost-only binding (127.0.0.1) & SCRAM-SHA-256", "No Public Exposure"],
        ["Process Isolation", "PM2 runs under dedicated unprivileged system user", "Non-Root Context"],
        ["Web & SSL", "Certbot TLS 1.2/1.3, HSTS & Security Headers", "A+ Grade Security"],
        ["OS Maintenance", "Automated security patches (dnf-automatic / unattended)", "Daily Auto-Update"]
    ]
    
    table = Table(checklist_data, colWidths=[1.4*inch, 3.6*inch, 1.8*inch])
    table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#0f172a")),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 8.5),
        ('BOTTOMPADDING', (0, 0), (-1, 0), 5),
        ('TOPPADDING', (0, 0), (-1, 0), 5),
        ('GRID', (0, 0), (-1, -1), 0.5, border_color),
        ('FONTNAME', (0, 1), (-1, -1), 'Helvetica'),
        ('FONTSIZE', (0, 1), (-1, -1), 8),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, bg_code]),
        ('TOPPADDING', (0, 1), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 1), (-1, -1), 4),
    ]))
    story.append(table)
    story.append(Spacer(1, 10))

    # Section 1: User & SSH Hardening
    story.append(Paragraph("1. User Access & SSH Hardening", h1_style))
    story.append(Paragraph(
        "Never run public services or SSH directly as root. Create a dedicated administrative user with sudo privileges:",
        body_style
    ))
    story.append(Paragraph(
        "<b># 1. Create a non-root admin user:</b><br/>"
        "useradd -m -s /bin/bash deployer<br/>"
        "passwd deployer<br/>"
        "usermod -aG wheel deployer   # On Rocky Linux / RHEL<br/>"
        "usermod -aG sudo deployer    # On Ubuntu<br/><br/>"
        "<b># 2. Configure SSH Key Auth (from your local computer):</b><br/>"
        "ssh-keygen -t ed25519 -C \"admin-key\"<br/>"
        "ssh-copy-id deployer@YOUR_SERVER_IP",
        code_style
    ))
    story.append(Paragraph(
        "Now edit <code>/etc/ssh/sshd_config</code> and enforce these hardening rules:",
        body_style
    ))
    story.append(Paragraph(
        "Port 2222                        # Change default port (reduces 99% of bot probes)<br/>"
        "PermitRootLogin no               # Strictly forbid root SSH logins<br/>"
        "PasswordAuthentication no         # Disable passwords; require SSH keys only<br/>"
        "PubkeyAuthentication yes<br/>"
        "MaxAuthTries 3                   # Drop after 3 bad attempts<br/>"
        "ClientAliveInterval 300<br/>"
        "ClientAliveCountMax 2            # Terminate idle sessions after 10 mins",
        code_style
    ))
    story.append(Paragraph(
        "Restart the SSH daemon: <code>systemctl restart sshd</code> (Keep your current session open while testing login in a new terminal!).",
        body_style
    ))

    # Section 2: Firewall
    story.append(Paragraph("2. Firewall Lockdown (firewalld on Rocky / UFW on Ubuntu)", h1_style))
    story.append(Paragraph(
        "Close all incoming ports except your custom SSH port and standard web traffic (80/443).",
        body_style
    ))
    story.append(Paragraph(
        "<b># For Rocky Linux (firewalld):</b><br/>"
        "systemctl enable --now firewalld<br/>"
        "firewall-cmd --permanent --add-port=2222/tcp   # Your custom SSH port<br/>"
        "firewall-cmd --permanent --remove-service=ssh   # Remove default port 22<br/>"
        "firewall-cmd --permanent --add-service=http<br/>"
        "firewall-cmd --permanent --add-service=https<br/>"
        "firewall-cmd --reload<br/><br/>"
        "<b># For Ubuntu (UFW):</b><br/>"
        "ufw default deny incoming<br/>"
        "ufw default allow outgoing<br/>"
        "ufw allow 2222/tcp<br/>"
        "ufw allow 80/tcp<br/>"
        "ufw allow 443/tcp<br/>"
        "ufw enable",
        code_style
    ))

    # Page Break for next section
    story.append(PageBreak())

    # Section 3: SELinux
    story.append(Paragraph("3. SELinux Security (Rocky Linux / RHEL)", h1_style))
    story.append(Paragraph(
        "Many online tutorials advise disabling SELinux (<code>setenforce 0</code>). <b>Never do this in production.</b> "
        "SELinux prevents zero-day exploits in Nginx or Node from compromising the underlying OS kernel. "
        "To allow Nginx to proxy connections to your Node.js apps without error, simply enable the network proxy boolean:",
        body_style
    ))
    story.append(Paragraph(
        "# Verify SELinux is enforcing:<br/>"
        "getenforce   # Output must be: Enforcing<br/><br/>"
        "# Allow Nginx to connect to local ports (3000 & 4000):<br/>"
        "setsebool -P httpd_can_network_connect 1<br/><br/>"
        "# Allow Nginx to read application static uploads if served directly:<br/>"
        "chcon -Rt httpd_sys_content_t /var/www/tutorgo/backend/var/uploads",
        code_style
    ))

    # Section 4: Fail2Ban
    story.append(Paragraph("4. Automated Intrusion Prevention (Fail2Ban)", h1_style))
    story.append(Paragraph(
        "Fail2Ban monitors log files and dynamically adds firewall drop rules for malicious IP addresses showing repeated failures.",
        body_style
    ))
    story.append(Paragraph(
        "<b># Install Fail2Ban:</b><br/>"
        "dnf install -y fail2ban      # On Rocky Linux<br/>"
        "apt install -y fail2ban      # On Ubuntu<br/><br/>"
        "<b># Create custom jail configuration at /etc/fail2ban/jail.local:</b><br/>"
        "[DEFAULT]<br/>"
        "bantime = 1h<br/>"
        "findtime = 10m<br/>"
        "maxretry = 4<br/><br/>"
        "[sshd]<br/>"
        "enabled = true<br/>"
        "port = 2222<br/>"
        "mode = aggressive",
        code_style
    ))
    story.append(Paragraph(
        "Enable and start the service: <code>systemctl enable --now fail2ban</code>. Check banned IPs anytime with <code>fail2ban-client status sshd</code>.",
        body_style
    ))

    # Section 5: PostgreSQL Hardening
    story.append(Paragraph("5. PostgreSQL Database Hardening", h1_style))
    story.append(Paragraph(
        "Ensure your database is isolated from external access and requires strict SCRAM-SHA-256 encryption:",
        body_style
    ))
    story.append(Paragraph(
        "• <b>Listen Address:</b> In <code>postgresql.conf</code>, verify <code>listen_addresses = '127.0.0.1'</code> (never <code>'*'</code>).<br/>"
        "• <b>Authentication:</b> In <code>pg_hba.conf</code>, use <code>scram-sha-256</code> for local socket and IPv4 connections.<br/>"
        "• <b>Principle of Least Privilege:</b> The application user (<code>tutorgo_user</code>) must only have privileges over <code>tutorgodb</code>, never superuser status.<br/>"
        "• <b>Automated Backups:</b> Set a daily cron job that encrypts dumps offsite.",
        bullet_style
    ))
    story.append(Paragraph(
        "<b># Sample Daily Backup Cron Script (/etc/cron.daily/tutorgo-backup):</b><br/>"
        "#!/bin/bash<br/>"
        "BACKUP_DIR=\"/var/backups/tutorgo\"<br/>"
        "mkdir -p $BACKUP_DIR<br/>"
        "pg_dump -U tutorgo_user -h 127.0.0.1 tutorgodb | gzip > $BACKUP_DIR/db_$(date +%Y%m%d).sql.gz<br/>"
        "find $BACKUP_DIR -type f -mtime +14 -delete   # Retain 14 days",
        code_style
    ))

    # Section 6: Kernel & Network Parameters
    story.append(Paragraph("6. Kernel & Network Stack Hardening (sysctl)", h1_style))
    story.append(Paragraph(
        "Add the following parameters to <code>/etc/sysctl.d/99-security.conf</code> to protect against IP spoofing and SYN flood attacks:",
        body_style
    ))
    story.append(Paragraph(
        "# Protect against SYN flood attacks:<br/>"
        "net.ipv4.tcp_syncookies = 1<br/>"
        "net.ipv4.tcp_max_syn_backlog = 2048<br/>"
        "net.ipv4.tcp_synack_retries = 2<br/><br/>"
        "# Disable ICMP ping broadcast response:<br/>"
        "net.ipv4.icmp_echo_ignore_broadcasts = 1<br/><br/>"
        "# Protect against IP spoofing:<br/>"
        "net.ipv4.conf.all.rp_filter = 1<br/>"
        "net.ipv4.conf.default.rp_filter = 1<br/><br/>"
        "# Disable source packet routing:<br/>"
        "net.ipv4.conf.all.accept_source_route = 0",
        code_style
    ))
    story.append(Paragraph("Apply changes immediately with: <code>sysctl -p /etc/sysctl.d/99-security.conf</code>.", body_style))

    # Page Break for final section
    story.append(PageBreak())

    # Section 7: Application & Environment Security
    story.append(Paragraph("7. Application Layer & Secret Management", h1_style))
    story.append(Paragraph(
        "Protect configuration secrets and application processes in the web layer:",
        body_style
    ))
    story.append(Paragraph(
        "<b># 1. Lock down file permissions for environment secrets:</b><br/>"
        "chmod 600 /var/www/tutorgo/backend/.env<br/>"
        "chmod 600 /var/www/tutorgo/frontend/.env.local<br/>"
        "chown -R deployer:deployer /var/www/tutorgo<br/><br/>"
        "<b># 2. Run PM2 under the unprivileged 'deployer' user (never root):</b><br/>"
        "su - deployer<br/>"
        "pm2 start deploy/ecosystem.config.cjs<br/>"
        "pm2 save<br/>"
        "pm2 startup   # Follow prompt with sudo",
        code_style
    ))

    # Section 8: Nginx HTTP Security Headers
    story.append(Paragraph("8. Nginx Hardening & HTTP Security Headers", h1_style))
    story.append(Paragraph(
        "Configure these security headers in your Nginx site configuration (<code>deploy/nginx-tutorgo.conf</code>):",
        body_style
    ))
    story.append(Paragraph(
        "# Hide Nginx version from attackers:<br/>"
        "server_tokens off;<br/><br/>"
        "# Enforce HTTPS Strict Transport Security (HSTS):<br/>"
        "add_header Strict-Transport-Security \"max-age=63072000; includeSubDomains; preload\" always;<br/><br/>"
        "# Prevent clickjacking:<br/>"
        "add_header X-Frame-Options \"SAMEORIGIN\" always;<br/><br/>"
        "# Prevent MIME-type sniffing:<br/>"
        "add_header X-Content-Type-Options \"nosniff\" always;<br/><br/>"
        "# Limit Cross-Site Scripting (XSS):<br/>"
        "add_header X-XSS-Protection \"1; mode=block\" always;<br/><br/>"
        "# Control Referrer Information:<br/>"
        "add_header Referrer-Policy \"strict-origin-when-cross-origin\" always;",
        code_style
    ))

    # Section 9: Automated System Updates
    story.append(Paragraph("9. Automated Security Updates", h1_style))
    story.append(Paragraph(
        "Ensure critical Linux kernel and security vulnerabilities are patched automatically without manual intervention:",
        body_style
    ))
    story.append(Paragraph(
        "<b># On Rocky Linux (dnf-automatic):</b><br/>"
        "dnf install -y dnf-automatic<br/>"
        "# Edit /etc/dnf/automatic.conf: set upgrade_type = security and apply_updates = yes<br/>"
        "systemctl enable --now dnf-automatic.timer<br/><br/>"
        "<b># On Ubuntu (unattended-upgrades):</b><br/>"
        "apt install -y unattended-upgrades<br/>"
        "dpkg-reconfigure -plow unattended-upgrades",
        code_style
    ))

    # Footer note
    story.append(Spacer(1, 15))
    story.append(HRFlowable(width="100%", thickness=0.5, color=border_color, spaceAfter=8))
    story.append(Paragraph(
        "<b>Summary:</b> Following this checklist ensures your Rocky Linux 10 / Ubuntu VPS operates under a "
        "hardened security posture: zero root SSH access, restrictive firewall, active SELinux enforcement, "
        "encrypted database connections, automated intrusion blocking via Fail2Ban, and isolated unprivileged runtime processes.",
        body_style
    ))

    doc.build(story, canvasmaker=NumberedCanvas)
    print(f"Successfully generated {filename}")

if __name__ == "__main__":
    build_pdf()
