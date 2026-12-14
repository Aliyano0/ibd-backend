/** Spec 064 §2: the CSV of the admin reports. */
import { toCsv } from "@utils/csv.js";

const lines = (csv: string) => csv.replace(/^\uFEFF/, "").split("\r\n");

describe("toCsv", () => {
  it("marks the file as UTF-8 and ends every row", () => {
    const csv = toCsv(["Name", "Total"], [["عائشہ", 12.5]]);
    expect(csv).toBe("\uFEFFName,Total\r\nعائشہ,12.5\r\n");
  });

  it("is only the header when there is nothing to list", () => {
    expect(lines(toCsv(["A", "B"], []))).toEqual(["A,B", ""]);
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(toCsv(["A"], [["a,b"], ['say "hi"'], ["two\nlines"]])).toBe(
      '\uFEFFA\r\n"a,b"\r\n"say ""hi"""\r\n"two\nlines"\r\n',
    );
  });

  it.each(["=1+1", "+923001234567", "-2", "@SUM(A1)", "\t=1"])(
    "does not let a spreadsheet run %j",
    (text) => {
      expect(lines(toCsv(["A"], [[text]]))[1]).toBe(`'${text}`);
    },
  );

  it("escapes a formula that also needs quoting", () => {
    expect(lines(toCsv(["A"], [['=HYPERLINK("http://x","y")']]))[1]).toBe(
      `"'=HYPERLINK(""http://x"",""y"")"`,
    );
  });

  it("leaves numbers as numbers and empties empty", () => {
    expect(lines(toCsv(["A", "B", "C", "D"], [[-5, null, undefined, Number.NaN]]))[1]).toBe(
      "-5,,,",
    );
  });
});
