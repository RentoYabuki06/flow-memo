import { describe, expect, it } from "vitest";
import { parseAuthHash } from "@/lib/authLink";

const jwt = `x.${btoa(JSON.stringify({ email: "a@example.com" }))}.y`;

describe("メールのリンクから戻ったとき", () => {
  it("種類を見分け、通常の画面のURLには反応しない", () => {
    expect(parseAuthHash("#/?tag=問い")).toBeNull();
    expect(parseAuthHash("")).toBeNull();
    expect(parseAuthHash(`#access_token=${jwt}&refresh_token=r&type=signup`)).toEqual({ kind: "confirmed" });
    expect(parseAuthHash("#error=access_denied&error_code=otp_expired&error_description=x")).toEqual({ kind: "expired" });
    expect(parseAuthHash(`#access_token=${jwt}&refresh_token=r&type=recovery`)).toMatchObject({ kind: "recovery", email: "a@example.com", refreshToken: "r" });
  });
});
