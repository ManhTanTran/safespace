"""Seed one clearly marked sample post per Page for local UI previews."""

from __future__ import annotations

from datetime import datetime, timezone
import sqlite3
import uuid

from .auth import AUTH


SAMPLE_POSTS = {
    "page-community-demo": (
        "Chào mừng đến với SafeSpace Cộng đồng!",
        "BÀI VIẾT MẪU · Đây là nơi mọi người chia sẻ trải nghiệm về an toàn số, đặt câu hỏi và cùng nhau trao đổi. "
        "Hãy tôn trọng nhau, giữ kín thông tin cá nhân và báo cáo nội dung khiến bạn lo ngại.\n\n"
        "Bạn muốn cùng cộng đồng thảo luận chủ đề nào đầu tiên?",
    ),
}


def seed_demo_posts() -> tuple[list[str], list[str]]:
    created: list[str] = []
    skipped: list[str] = []
    with sqlite3.connect(AUTH.db_path, timeout=15, isolation_level=None) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS page_posts (
                post_id TEXT PRIMARY KEY,
                page_id TEXT NOT NULL,
                author_id TEXT NOT NULL,
                author_name TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                body TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        post_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(page_posts)").fetchall()
        }
        if "title" not in post_columns:
            conn.execute("ALTER TABLE page_posts ADD COLUMN title TEXT NOT NULL DEFAULT ''")
        page_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(pages)").fetchall()
        }
        archived_select = ", archived_at" if "archived_at" in page_columns else ", NULL AS archived_at"
        pages = conn.execute(
            f"SELECT page_id, name, platform{archived_select} FROM pages ORDER BY name"
        ).fetchall()
        for page in pages:
            page_id = str(page["page_id"])
            if page["archived_at"] is not None:
                skipped.append(f"{page['name']} (Page đã lưu trữ)")
                continue
            if str(page["platform"]) != "web":
                skipped.append(f"{page['name']} (chỉ tạo bài viết cho Page Website)")
                continue
            if conn.execute("SELECT 1 FROM page_posts WHERE page_id = ? LIMIT 1", (page_id,)).fetchone():
                skipped.append(f"{page['name']} (đã có bài viết)")
                continue

            admin = conn.execute(
                """
                SELECT u.user_id, u.display_name
                FROM page_memberships m
                JOIN auth_users u ON u.user_id = m.user_id
                WHERE m.page_id = ? AND m.role = 'community_admin' AND m.status = 'active'
                ORDER BY m.created_at
                LIMIT 1
                """,
                (page_id,),
            ).fetchone()
            if admin is None:
                skipped.append(f"{page['name']} (chưa có Community Admin đang hoạt động)")
                continue

            title, body = SAMPLE_POSTS.get(
                page_id,
                (
                    f"Chào mừng bạn đến với {page['name']}!",
                    "BÀI VIẾT MẪU · Đây là nội dung minh họa để xem bài viết và gửi bình luận theo bài viết. "
                    "Hãy cùng trao đổi một cách tôn trọng và an toàn.",
                ),
            )
            conn.execute(
                """
                INSERT INTO page_posts (post_id, page_id, author_id, author_name, title, body, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"post-demo-{uuid.uuid4().hex}",
                    page_id,
                    str(admin["user_id"]),
                    str(admin["display_name"]),
                    title,
                    body,
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
            created.append(str(page["name"]))
        conn.commit()
    return created, skipped


def main() -> None:
    created, skipped = seed_demo_posts()
    print(f"Đã tạo bài viết mẫu cho {len(created)} Page: {', '.join(created) or 'không có'}.")
    if skipped:
        print(f"Đã bỏ qua {len(skipped)} Page: {'; '.join(skipped)}.")


if __name__ == "__main__":
    main()
