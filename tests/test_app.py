import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from docx import Document

from app import create_app

MATERIAL = "小明每天早上都會到公園散步，今天他遇見一隻迷路的小狗，於是帶牠去找主人，最後順利讓牠回家。"


class AppTest(unittest.TestCase):
    def setUp(self):
        self.saved_key = os.environ.pop("GEMINI_API_KEY", None)  # 測試一律走示範模式
        self.tmp = tempfile.TemporaryDirectory()
        self.app = create_app(Path(self.tmp.name) / "test.db")
        os.environ.pop("APP_PASSWORD", None)
        self.client = self.app.test_client()

    def tearDown(self):
        if self.saved_key:
            os.environ["GEMINI_API_KEY"] = self.saved_key
        self.tmp.cleanup()

    def upload(self, name, data):
        return self.client.post("/api/extract", data={"file": (io.BytesIO(data), name)})

    def test_evaluate_saves_record(self):
        res = self.client.post("/api/evaluate", data={"material": MATERIAL, "typed": "小明幫小狗回家"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json["report"]["score"], 3.0)
        self.assertEqual(len(self.client.get("/api/records").json["records"]), 1)
        self.client.delete("/api/records")
        self.assertEqual(self.client.get("/api/records").json["records"], [])

    def test_records_are_private_per_browser(self):
        self.client.post("/api/evaluate", data={"material": MATERIAL, "typed": "復述"})
        other = self.app.test_client()
        self.assertEqual(other.get("/api/records").json["records"], [])
        other.delete("/api/records")
        self.assertEqual(len(self.client.get("/api/records").json["records"]), 1)

    def test_password(self):
        os.environ["APP_PASSWORD"] = "測試pw"
        try:
            self.assertEqual(self.client.get("/").status_code, 401)
            self.assertEqual(self.client.get("/", auth=("a", "wrong")).status_code, 401)
            os.environ["APP_PASSWORD"] = "pw123"
            self.assertEqual(self.client.get("/", auth=("a", "pw123")).status_code, 200)
        finally:
            os.environ.pop("APP_PASSWORD")

    def test_quota(self):
        import ai
        real = ai.evaluate
        ai.evaluate = lambda material, audio=None, typed_text="": ai._demo(material, typed_text)
        os.environ.update(GEMINI_API_KEY="fake", MAX_PER_VISITOR="1")
        try:
            client = create_app(Path(self.tmp.name) / "q.db").test_client()
            form = {"material": MATERIAL, "typed": "x"}
            self.assertEqual(client.post("/api/evaluate", data=form).status_code, 200)
            self.assertEqual(client.post("/api/evaluate", data=form).status_code, 429)
        finally:
            ai.evaluate = real
            os.environ.pop("GEMINI_API_KEY"); os.environ.pop("MAX_PER_VISITOR")

    def test_rejects_bad_input(self):
        self.assertEqual(self.client.post("/api/evaluate", data={"material": "太短", "typed": "x"}).status_code, 400)
        self.assertEqual(self.client.post("/api/evaluate", data={"material": MATERIAL}).status_code, 400)

    def test_dimension_order(self):
        page = self.client.get("/").get_data(as_text=True)
        script = page.split("window.DIMENSIONS = ")[1].split("</script>")[0]
        self.assertLess(script.index("focus"), script.index("clarity"))

    def test_extract_docx(self):
        doc, buffer = Document(), io.BytesIO()
        doc.add_paragraph(MATERIAL)
        doc.save(buffer)
        self.assertEqual(self.upload("a.docx", buffer.getvalue()).json["text"], MATERIAL)

    def test_extract_errors(self):
        for name, data in [("a.doc", b"x"), ("a.exe", b"x"), ("a.pdf", b"not a pdf"), ("a.txt", b"   ")]:
            res = self.upload(name, data)
            self.assertEqual(res.status_code, 400, name)
            self.assertIn("error", res.json)


if __name__ == "__main__":
    unittest.main()
