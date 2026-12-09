"""FastAPI starter: a JSON API with a health check; interactive docs at /docs."""
import os

from fastapi import FastAPI

app = FastAPI(title="ITC-HOST starter")


@app.get("/")
def root() -> dict:
    return {"message": "FastAPI is running", "commit": os.environ.get("GIT_COMMIT", "")[:7], "docs": "/docs"}


@app.get("/health")
def health() -> dict:
    return {"ok": True}
