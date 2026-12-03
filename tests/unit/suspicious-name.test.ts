/**
 * Spec 059 (D-01): the sign-up name gate keeps refusing the bot names it was built for (spec 008) without
 * refusing real customers. Before this change every name in "real names" below except the plain Latin ones
 * was refused with "Please provide a valid name".
 */
import { describe, expect, it } from "@jest/globals";
import { isSuspiciousName } from "../../src/utils/emailValidation.js";

describe("isSuspiciousName (spec 008 gate, spec 059 D-01)", () => {
  it.each([
    "Ayesha Khan",
    "Muhammad Ali",
    "Rabia",
    "M. Ahsan",
    "Fatima-Tuz-Zahra",
    "Ahmed DeSouza",
    "Ali McDonald",
    "Sean O'Brien",
    "Sean O’Brien",
    "Syed AbdulRehman",
    "MUHAMMAD USMAN",
    "zainab bibi",
    "Jo",
    "عائشہ خان",
    "محمد علی",
    "سید حسن رضا",
    "نرگس‌بانو",
    "José Núñez",
    "Zoë Brontë",
  ])("accepts the real name %s", (name) => {
    expect(isSuspiciousName(name)).toBe(false);
  });

  it.each([
    ["the original bot example", "mKyQccotXbofaweNh"],
    ["the same in lower case", "mkyqccotxbofawenh"],
    ["capitals in three places", "KyQccotXbofaweNh"],
    ["keyboard mashing", "asdfgh"],
    ["keyboard mashing with a surname", "Qwerty Smith"],
    ["repeated letter", "aaaa"],
    ["no vowels", "xqzvbnmtrplk"],
    ["too few vowels", "Brrkt Smthh"],
    ["digits only", "12345678"],
    ["numbered user", "User 123"],
    ["a link", "http://spam.example"],
    ["symbols", "<script>"],
    ["an emoji", "Ali 😀"],
    ["one letter", "A"],
    ["empty", "   "],
  ])("refuses %s (%s)", (_label, name) => {
    expect(isSuspiciousName(name)).toBe(true);
  });
});
