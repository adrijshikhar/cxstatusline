import { expect, test } from "bun:test";
import { removeWindowsHome } from "./home";

const failure = (code: string) => Object.assign(new Error(code), { code });

test("home cleanup waits only while Windows holds a lock", async () => {
  const delays: number[] = [];
  let attempts = 0;
  await removeWindowsHome(() => {
    if (++attempts < 3) throw failure("EBUSY");
  }, async ms => { delays.push(ms); });
  expect(attempts).toBe(3);
  expect(delays).toEqual([100, 200]);
});

test("home cleanup reports the last lock and fails immediately on unrelated errors", async () => {
  const delays: number[] = [];
  const sleep = async (ms: number) => { delays.push(ms); };
  const last = failure("EBUSY");
  let attempts = 0;
  await expect(removeWindowsHome(() => {
    throw ++attempts === 6 ? last : failure("EBUSY");
  }, sleep)).rejects.toBe(last);
  expect(delays).toEqual([100, 200, 300, 400, 500]);

  const permanent = failure("EIO");
  await expect(removeWindowsHome(() => { throw permanent; }, sleep)).rejects.toBe(permanent);
  expect(delays).toHaveLength(5);
});
