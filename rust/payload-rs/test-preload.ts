// Exercise the existing renderer with the native parser in this test process only.
import { mock } from "bun:test";
import { PayloadError, type PayloadV1 } from "../../src/payload";

const native = require("./index.cjs");
const ErrorType = PayloadError;
mock.module("../../src/payload", () => ({
  PayloadError: ErrorType,
  parsePayload(text: string): PayloadV1 {
    try {
      return native.parsePayload(text);
    } catch (error) {
      // runRender checks instanceof PayloadError to distinguish invalid input from an internal fault.
      if (error instanceof Error && /^payload(?:_version| )/.test(error.message)) {
        throw new ErrorType(error.message);
      }
      throw error;
    }
  },
}));
