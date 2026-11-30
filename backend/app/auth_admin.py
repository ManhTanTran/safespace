"""Create moderator accounts through a local interactive setup command."""

from __future__ import annotations

import sys

from .auth import AUTH, DEFAULT_ADMIN_EMAIL, DEFAULT_MODERATOR_TEMP_PASSWORD


def main() -> None:
    create_community_admin = len(sys.argv) > 1 and sys.argv[1] == "community-admin"
    if create_community_admin:
        print(f"Community Admin mặc định: {DEFAULT_ADMIN_EMAIL}")
        print("Mật khẩu ban đầu: 1234567890")
        return

    print("Tạo tài khoản Moderator SafeSpace")
    username = input("Tên tài khoản: ").strip()
    try:
        user = AUTH.create_account(
            email=f"{username.lower()}@moderator.safespace.local",
            username=username,
            display_name=username,
            password=DEFAULT_MODERATOR_TEMP_PASSWORD,
            role="moderator",
            must_change_password=True,
        )
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise SystemExit("Tên tài khoản này đã được sử dụng.") from exc
        raise
    print(f"Đã tạo Moderator {user['display_name']} ({user['username']}). Mật khẩu tạm: {DEFAULT_MODERATOR_TEMP_PASSWORD}; lần đăng nhập đầu tiên phải đổi mật khẩu.")


if __name__ == "__main__":
    main()
