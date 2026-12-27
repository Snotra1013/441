"""說說芽：復述練習網站。執行 python app.py 後開啟 http://127.0.0.1:5000"""
import hmac
import os
import re
import threading
import uuid
from datetime import date
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, Response, g, jsonify, render_template, request
from werkzeug.middleware.proxy_fix import ProxyFix

import ai
import db
from extract import MAX_CHARS, ExtractError, extract_text

BASE = Path(__file__).parent
load_dotenv(BASE / ".env")

MIN_MATERIAL = 30


class Quota:
    """每天的 AI 評分次數上限，避免公開連結把免費額度用光。重新啟動後歸零。"""

    def __init__(self, per_visitor, total):
        self.per_visitor, self.total = per_visitor, total
        self.lock = threading.Lock()
        self.day, self.count, self.by_visitor = None, 0, {}

    def take(self, visitor):
        with self.lock:
            today = date.today()
            if self.day != today:
                self.day, self.count, self.by_visitor = today, 0, {}
            used = self.by_visitor.get(visitor, 0)
            if self.count >= self.total or used >= self.per_visitor:
                return False
            self.count += 1
            self.by_visitor[visitor] = used + 1
            return True


def create_app(db_path=None):
    app = Flask(__name__)
    app.jinja_env.policies["json.dumps_kwargs"] = {"sort_keys": False}  # 保持五個評分面向的順序
    app.config["MAX_CONTENT_LENGTH"] = 15 * 1024 * 1024
    app.config["DB_PATH"] = str(db_path or BASE / "records.db")
    db.init(app.config["DB_PATH"])
    if os.getenv("TRUST_PROXY"):  # 在雲端主機後面時，才能得知連線是 https
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    quota = Quota(int(os.getenv("MAX_PER_VISITOR", "30")), int(os.getenv("MAX_TOTAL", "150")))

    def fail(message, status=400):
        return jsonify(error=message), status

    @app.before_request
    def check_visitor():
        # 有設定 APP_PASSWORD（部署到網路時）就要先輸入密碼，避免陌生人用掉 AI 額度
        password = os.getenv("APP_PASSWORD")
        if password:
            given = (request.authorization and request.authorization.password) or ""
            if not hmac.compare_digest(given.encode(), password.encode()):
                return Response("需要密碼", 401, {"WWW-Authenticate": 'Basic realm="shuoshuoya"'})
        # 每個瀏覽器配一個隨機代號，各自只看得到自己的紀錄
        uid = request.cookies.get("uid", "")
        g.uid = uid if re.fullmatch(r"[0-9a-f]{32}", uid) else uuid.uuid4().hex

    @app.after_request
    def remember_visitor(response):
        if "uid" in g and request.cookies.get("uid") != g.uid:
            response.set_cookie("uid", g.uid, max_age=365 * 24 * 3600, httponly=True, samesite="Lax", secure=request.is_secure)
        return response

    @app.get("/")
    def index():
        return render_template("index.html", demo=ai.is_demo(), dimensions=ai.DIMENSIONS, max_chars=MAX_CHARS)

    @app.post("/api/extract")
    def api_extract():
        file = request.files.get("file")
        if not file or not file.filename:
            return fail("請先選擇檔案")
        try:
            text, truncated = extract_text(file.filename, file.read())
        except ExtractError as exc:
            return fail(str(exc))
        return jsonify(text=text, truncated=truncated)

    @app.post("/api/evaluate")
    def api_evaluate():
        material = request.form.get("material", "").strip()
        typed = request.form.get("typed", "").strip()[:MAX_CHARS]
        upload = request.files.get("audio")
        audio = upload.read() if upload else b""

        if len(material) < MIN_MATERIAL:
            return fail(f"材料太短了，至少 {MIN_MATERIAL} 個字")
        if len(material) > MAX_CHARS:
            return fail(f"材料超過 {MAX_CHARS} 字，請分段練習")
        if not audio and not typed:
            return fail("沒有收到錄音或文字")
        if not ai.is_demo() and not quota.take(g.uid):
            return fail("今天的試用次數用完了，請明天再來", 429)

        try:
            report = ai.evaluate(material, audio=audio or None, typed_text=typed)
        except ai.AIError as exc:
            return fail(str(exc), 502)

        title = material.splitlines()[0][:24]
        record_id = db.add(app.config["DB_PATH"], g.uid, title, report)
        return jsonify(id=record_id, title=title, report=report)

    @app.get("/api/records")
    def api_records():
        return jsonify(records=db.all_records(app.config["DB_PATH"], g.uid))

    @app.delete("/api/records")
    def api_clear():
        db.clear(app.config["DB_PATH"], g.uid)
        return jsonify(ok=True)

    @app.errorhandler(413)
    def too_large(_):
        return fail("檔案太大了（上限 15 MB）", 413)

    return app


if __name__ == "__main__":
    create_app().run(port=int(os.getenv("PORT", "5000")))
