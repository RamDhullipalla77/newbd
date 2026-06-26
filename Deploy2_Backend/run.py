"""Run the backend server.

Single server on PORT (default 8031).
"""

import uvicorn
from app.config import settings

if __name__ == "__main__":
    print(f"[OK] API server       : http://http://192.168.10.237:{settings.PORT}")
    print(f"[OK] Debug / reload   : {settings.DEBUG}")

    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=settings.DEBUG,
        log_level="info",
    )
