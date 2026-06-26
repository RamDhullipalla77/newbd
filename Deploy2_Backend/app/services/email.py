"""Email sending service with SMTP and M365 Graph API support."""

import asyncio
from typing import Optional, List
from abc import ABC, abstractmethod
import aiosmtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart

from app.config import settings


class EmailProvider(ABC):
    """Abstract base class for email providers."""
    
    @abstractmethod
    async def send(self, to_email: str, subject: str, html_content: str) -> bool:
        pass


class SMTPEmailProvider(EmailProvider):
    """SMTP-based email provider (Gmail, SendGrid, etc.)"""
    
    def __init__(self, host: str, port: int, user: str, password: str, from_email: str):
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self.from_email = from_email
    
    async def send(self, to_email: str, subject: str, html_content: str) -> bool:
        """Send email via SMTP."""
        try:
            # Create message
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject
            msg["From"] = self.from_email
            msg["To"] = to_email
            msg.attach(MIMEText(html_content, "html"))
            
            # Send via SMTP
            async with aiosmtplib.SMTP(hostname=self.host, port=self.port) as smtp:
                await smtp.login(self.user, self.password)
                await smtp.send_message(msg)
            
            print(f"[EMAIL] SMTP sent to {to_email}")
            return True
        except Exception as e:
            print(f"[EMAIL] SMTP failed for {to_email}: {e}")
            return False


class M365EmailProvider(EmailProvider):
    """Microsoft 365 Graph API email provider."""
    
    def __init__(self, tenant_id: str, client_id: str, client_secret: str, sender_email: str):
        self.tenant_id = tenant_id
        self.client_id = client_id
        self.client_secret = client_secret
        self.sender_email = sender_email
        self._access_token = None
        self._token_expires_at = 0
    
    async def _get_access_token(self) -> Optional[str]:
        """Get M365 access token using client credentials flow."""
        import time
        import aiohttp
        from urllib.parse import urlencode
        
        # Return cached token if still valid
        if self._access_token and time.time() < self._token_expires_at - 60:
            return self._access_token
        
        try:
            token_url = f"https://login.microsoftonline.com/{self.tenant_id}/oauth2/v2.0/token"
            
            async with aiohttp.ClientSession() as session:
                data = {
                    "client_id": self.client_id,
                    "client_secret": self.client_secret,
                    "scope": "https://graph.microsoft.com/.default",
                    "grant_type": "client_credentials",
                }
                
                async with session.post(token_url, data=data) as resp:
                    if resp.status == 200:
                        result = await resp.json()
                        self._access_token = result.get("access_token")
                        self._token_expires_at = time.time() + result.get("expires_in", 3600)
                        return self._access_token
                    else:
                        print(f"[M365] Token request failed: {resp.status}")
                        return None
        except Exception as e:
            print(f"[M365] Token error: {e}")
            return None
    
    async def send(self, to_email: str, subject: str, html_content: str) -> bool:
        """Send email via M365 Graph API."""
        import aiohttp
        
        try:
            token = await self._get_access_token()
            if not token:
                print("[M365] Failed to get access token")
                return False
            
            # Graph API endpoint — app-only requires /users/{sender}/sendMail
            url = f"https://graph.microsoft.com/v1.0/users/{self.sender_email}/sendMail"
            
            # Prepare email
            payload = {
                "message": {
                    "subject": subject,
                    "body": {
                        "contentType": "HTML",
                        "content": html_content,
                    },
                    "toRecipients": [
                        {"emailAddress": {"address": to_email}}
                    ],
                    "from": {
                        "emailAddress": {"address": self.sender_email}
                    }
                },
                "saveToSentItems": "true",
            }
            
            headers = {"Authorization": f"Bearer {token}"}
            
            async with aiohttp.ClientSession() as session:
                async with session.post(url, json=payload, headers=headers) as resp:
                    if resp.status in [200, 202]:
                        print(f"[M365] Email sent to {to_email}")
                        return True
                    else:
                        error = await resp.text()
                        print(f"[M365] Send failed ({resp.status}): {error}")
                        return False
        except Exception as e:
            print(f"[M365] Error: {e}")
            return False


# Global email provider instance
_email_provider: Optional[EmailProvider] = None


def get_email_provider() -> Optional[EmailProvider]:
    """Get configured email provider, or None if not configured."""
    global _email_provider
    
    if _email_provider:
        return _email_provider
    
    # Try M365 first
    if settings.M365_TENANT_ID and settings.M365_CLIENT_ID and settings.M365_CLIENT_SECRET and settings.M365_SENDER_EMAIL:
        _email_provider = M365EmailProvider(
            tenant_id=settings.M365_TENANT_ID,
            client_id=settings.M365_CLIENT_ID,
            client_secret=settings.M365_CLIENT_SECRET,
            sender_email=settings.M365_SENDER_EMAIL,
        )
        print("[EMAIL] Using M365 provider")
        return _email_provider
    
    # Try SMTP
    if settings.SMTP_HOST and settings.SMTP_USER and settings.SMTP_PASSWORD and settings.SMTP_FROM_EMAIL:
        _email_provider = SMTPEmailProvider(
            host=settings.SMTP_HOST,
            port=settings.SMTP_PORT,
            user=settings.SMTP_USER,
            password=settings.SMTP_PASSWORD,
            from_email=settings.SMTP_FROM_EMAIL,
        )
        print("[EMAIL] Using SMTP provider")
        return _email_provider
    
    print("[EMAIL] No email provider configured (M365 or SMTP required)")
    return None


async def send_otp_email(to_email: str, code: str, expires_minutes: int = 10) -> bool:
    """Send OTP code via email."""
    provider = get_email_provider()
    if not provider:
        print(f"[EMAIL] Cannot send OTP - no provider configured")
        return False
    
    subject = "Your CoordViz Access Code"
    html_content = f"""
    <html>
        <body style="font-family: sans-serif;">
            <h2>CoordViz Access Code</h2>
            <p>Your access code is:</p>
            <h1 style="letter-spacing: 5px; color: #0696D7;">{code}</h1>
            <p>This code expires in {expires_minutes} minutes.</p>
            <p>If you did not request this code, you can safely ignore this email.</p>
            <hr>
            <p style="color: #666; font-size: 12px;">
                CoordViz - Construction Asset Tracker<br>
                <a href="https://coordviz.app">https://coordviz.app</a>
            </p>
        </body>
    </html>
    """
    
    return await provider.send(to_email, subject, html_content)


async def send_welcome_email(to_email: str, full_name: str = None) -> bool:
    """Send welcome email to new user."""
    provider = get_email_provider()
    if not provider:
        return False
    
    name = full_name or to_email.split("@")[0]
    subject = "Welcome to CoordViz"
    html_content = f"""
    <html>
        <body style="font-family: sans-serif;">
            <h2>Welcome to CoordViz, {name}!</h2>
            <p>Your account has been created. You can now log in using your email address.</p>
            <p><a href="https://coordviz.app/login" style="background-color: #0696D7; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px; display: inline-block;">Log In</a></p>
            <hr>
            <p style="color: #666; font-size: 12px;">
                CoordViz - Construction Asset Tracker
            </p>
        </body>
    </html>
    """
    
    return await provider.send(to_email, subject, html_content)
