"""Flask starter: one page and a health check, served by gunicorn."""
from flask import Flask, jsonify

app = Flask(__name__)


@app.get("/")
def index():
    return "<!doctype html><title>Flask on ITC-HOST</title><h1 style='font:600 28px system-ui'>Flask is running</h1>"


@app.get("/health")
def health():
    return jsonify(ok=True)
