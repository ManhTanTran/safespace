"""Create moderator accounts through a local interactive setup command."""

from __future__ import annotations

import getpass

from .auth import AUTH


def main() -> None:
    print("Tạo tài khoản moderator SafeSpace")
    email = input("Email: ").strip()
    display_name = input("Tên hiển thị: ").strip()
    password = getpass.getpass("Mật khẩu (ít nhất 10 ký tự): ")
    confirmation = getpass.getpass("Nhập lại mật khẩu: ")
    if password != confirmation:
        raise SystemExit("Hai mật khẩu chưa trùng nhau.")
    try:
        user = AUTH.create_account(email=email, display_name=display_name, password=password, role="moderator")
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise SystemExit("Email này đã có tài khoản SafeSpace.") from exc
        raise
    print(f"Đã tạo moderator {user['display_name']} ({user['email']}). Đăng nhập tại /user.")


if __name__ == "__main__":
    main()
