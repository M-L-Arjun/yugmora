"""Lightweight SQLite persistence for AXIOM CV detections, uploads, and session metadata."""

from __future__ import annotations
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List


class AxiomDatabase:
    def __init__(self, db_path: str = "./axiom_cv.db") -> None:
        self.db_path = Path(db_path)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS detections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source TEXT NOT NULL,
                    label TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    category TEXT,
                    bbox_json TEXT NOT NULL,
                    model_id TEXT,
                    metadata_json TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS uploaded_analyses (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    filename TEXT,
                    width INTEGER,
                    height INTEGER,
                    objects_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.commit()

    def save_detection(
        self,
        source: str,
        label: str,
        confidence: float,
        bbox: List[int],
        category: str,
        model_id: str | None = None,
        metadata: Dict[str, Any] | None = None,
    ) -> int:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO detections (source, label, confidence, category, bbox_json, model_id, metadata_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source,
                    label,
                    float(confidence),
                    category,
                    json.dumps(bbox),
                    model_id,
                    json.dumps(metadata or {}),
                    now,
                ),
            )
            conn.commit()
            return int(cur.lastrowid)

    def save_upload_analysis(
        self, filename: str, width: int, height: int, objects: List[Dict[str, Any]]
    ) -> int:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO uploaded_analyses (filename, width, height, objects_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (filename, width, height, json.dumps(objects), now),
            )
            conn.commit()
            return int(cur.lastrowid)

    def list_recent_detections(self, limit: int = 30) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM detections ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        return [
            {
                "id": r["id"],
                "source": r["source"],
                "label": r["label"],
                "confidence": r["confidence"],
                "category": r["category"],
                "bounding_box": json.loads(r["bbox_json"]),
                "model_id": r["model_id"],
                "metadata": json.loads(r["metadata_json"] or "{}"),
                "created_at": r["created_at"],
            }
            for r in rows
        ]
