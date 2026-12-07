import { it, expect } from "vitest";
import { readJson } from "../lib/request";
it("parses bounded JSON without trusting a content-length header", async () => {
  const request = new Request("https://portal.example.test", {
    method: "POST",
    body: '{"value":1}',
  });
  expect(await readJson(request, 100)).toEqual({ value: 1 });
});
it("rejects oversized streamed bodies and invalid JSON", async () => {
  const request = new Request("https://portal.example.test", {
    method: "POST",
    body: '{"value":"too long"}',
  });
  await expect(readJson(request, 8)).rejects.toThrow("too large");
  await expect(
    readJson(
      new Request("https://portal.example.test", {
        method: "POST",
        body: "not-json",
      }),
    ),
  ).rejects.toThrow();
});
it("rejects declared oversized bodies before consuming them", async () => {
  const request = new Request("https://portal.example.test", {
    method: "POST",
    headers: { "content-length": "200" },
    body: "{}",
  });
  await expect(readJson(request, 100)).rejects.toThrow("too large");
});
