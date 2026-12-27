export function sessionTokenCookie(cookie: string) {
  return (
    cookie
      .split(";")
      .map((value) => value.trim())
      .find((value) => value.split("=", 1)[0]?.endsWith(".session_token")) ?? ""
  );
}
