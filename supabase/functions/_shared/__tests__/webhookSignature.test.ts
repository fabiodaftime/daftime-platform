import { describe, expect, it } from "vitest";
import { hmacSha256Hex, nangoSignatureValid, timingSafeEqual } from "../webhookSignature.ts";

const SECRET = "cle-de-signature-de-test";
const BODY = JSON.stringify({ type: "auth", success: true, connectionId: "c-1", endUser: { endUserId: "client-1" } });

describe("timingSafeEqual", () => {
  it("compare en entier", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});

describe("nangoSignatureValid — signature Nango vérifiée en entier (C48)", () => {
  it("accepte la signature exacte du corps", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(await nangoSignatureValid(BODY, sig, SECRET)).toBe(true);
  });

  it("tolère seulement le préfixe sha256= et la casse", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    expect(await nangoSignatureValid(BODY, `sha256=${sig}`, SECRET)).toBe(true);
    expect(await nangoSignatureValid(BODY, sig.toUpperCase(), SECRET)).toBe(true);
  });

  it("refuse ce que l'ancienne comparaison « se termine par » acceptait", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    expect(await nangoSignatureValid(BODY, `nimportequoi${sig}`, SECRET)).toBe(false);
    expect(await nangoSignatureValid(BODY, `v1=${sig}`, SECRET)).toBe(false);
  });

  it("refuse un corps modifié, une autre clé, une signature tronquée ou absente", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    expect(await nangoSignatureValid(BODY.replace("client-1", "client-2"), sig, SECRET)).toBe(false);
    expect(await nangoSignatureValid(BODY, await hmacSha256Hex("autre-cle", BODY), SECRET)).toBe(false);
    expect(await nangoSignatureValid(BODY, sig.slice(0, 63), SECRET)).toBe(false);
    expect(await nangoSignatureValid(BODY, null, SECRET)).toBe(false);
    expect(await nangoSignatureValid(BODY, "", SECRET)).toBe(false);
  });

  it("refuse tout quand la clé de signature n'est pas posée", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    expect(await nangoSignatureValid(BODY, sig, "")).toBe(false);
    expect(await nangoSignatureValid(BODY, "a".repeat(64), "")).toBe(false);
  });
});
