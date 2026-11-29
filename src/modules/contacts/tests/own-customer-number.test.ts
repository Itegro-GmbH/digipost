import { describe, expect, it } from "vitest";

import { formatOwnCustomerNumber, isOwnCustomerNumber } from "@/modules/contacts";

describe("formatOwnCustomerNumber", () => {
  it("prefixes K- and pads the workspace counter to five digits", () => {
    expect(formatOwnCustomerNumber(1)).toBe("K-00001");
    expect(formatOwnCustomerNumber(42)).toBe("K-00042");
    expect(formatOwnCustomerNumber(99999)).toBe("K-99999");
  });

  it("simply grows a sixth digit after 99999", () => {
    expect(formatOwnCustomerNumber(100000)).toBe("K-100000");
  });

  it("refuses a counter value that is not a positive integer", () => {
    expect(() => formatOwnCustomerNumber(0)).toThrow(RangeError);
    expect(() => formatOwnCustomerNumber(-1)).toThrow(RangeError);
    expect(() => formatOwnCustomerNumber(1.5)).toThrow(RangeError);
  });
});

describe("isOwnCustomerNumber", () => {
  it("recognizes exactly the produced shape", () => {
    expect(isOwnCustomerNumber("K-00001")).toBe(true);
    expect(isOwnCustomerNumber("K-100000")).toBe(true);
    expect(isOwnCustomerNumber("K-00000")).toBe(false);
    expect(isOwnCustomerNumber("K-1")).toBe(false);
    expect(isOwnCustomerNumber("12345")).toBe(false);
  });
});
