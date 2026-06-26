"""
Sample test file for backend FastAPI project routes
Run with: pytest
"""
import asyncio
import pytest
import httpx
from app.main import app

@pytest.mark.asyncio
async def test_health_check():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        resp = await ac.get("/health")
        assert resp.status_code == 200
        assert resp.json()["status"] == "healthy"

# Add more endpoint tests for create/list/delete project
