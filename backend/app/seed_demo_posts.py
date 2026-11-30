"""Seed one clearly marked sample post per Page for local UI previews."""

from __future__ import annotations

from datetime import datetime, timezone
import sqlite3
import uuid

from .auth import AUTH


SAMPLE_POSTS = {
    "page-community-demo": (
        "BÀI VIẾT MẪU · Chào mừng đến với SafeSpace Cộng đồng!\n\n"
        "Đây là nơi mọi người chia sẻ trải nghiệm về an toàn số, đặt câu hỏi và cùng nhau trao đổi. "
        "Hãy tôn trọng nhau, giữ kín thông tin cá nhân và báo cáo nội dung khiến bạn lo ngại.\n\n"
        "Bạn muốn cùng cộng đồng thảo luận chủ đề nào đầu tiên?"
    ),
    "page-youtube-demo": (
        "BÀI VIẾT MẪU · Video mới trong tuần đã lên sóng!\n\n"
        "Video lần này chia sẻ cách nhận biết đường dẫn lừa đảo và bảo vệ tài khoản. "
        "Sau khi xem, bạn thấy dấu hiệu nào dễ bị bỏ qua nhất?\n\n"
        "Hãy chia sẻ góc nhìn lịch sự; đừng đăng mật khẩu, mã xác minh hoặc thông tin riêng tư trong bình luận."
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
                body TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        pages = conn.execute("SELECT page_id, name FROM pages ORDER BY name").fetchall()
        for page in pages:
            page_id = str(page["page_id"])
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

            body = SAMPLE_POSTS.get(
                page_id,
                f"BÀI VIẾT MẪU · Chào mừng bạn đến với {page['name']}!\n\n"
                "Đây là nội dung minh họa để xem bài viết trong khu vực Thảo luận và Bình luận của tôi. "
                "Hãy cùng trao đổi một cách tôn trọng và an toàn.",
            )
            conn.execute(
                """
                INSERT INTO page_posts (post_id, page_id, author_id, author_name, body, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    f"post-demo-{uuid.uuid4().hex}",
                    page_id,
                    str(admin["user_id"]),
                    str(admin["display_name"]),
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
