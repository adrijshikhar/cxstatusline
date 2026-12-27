import { describe, expect, it } from "bun:test";
import { buildFileUrl, buildIdeFileUrl } from "../../src/utils/hyperlink";

describe("buildIdeFileUrl", () => {
    it.each(["vscode", "cursor", "zed"] as const)("preserves POSIX backslashes and normalizes Windows separators for %s", (mode) => {
        expect(buildIdeFileUrl("/tmp/中文 a\\b#?%", mode)).toBe(`${mode}://file/tmp/%E4%B8%AD%E6%96%87%20a%5Cb%23%3F%25`);
        expect(buildIdeFileUrl("C:\\Work\\my repo", mode)).toBe(`${mode}://file/C:/Work/my%20repo`);
        expect(buildIdeFileUrl("\\\\server\\share\\my repo", mode)).toBe(`${mode}://file//server/share/my%20repo`);
    });

    it("returns null for relative paths, invalid UNC authorities, and malformed surrogates", () => {
        expect(buildIdeFileUrl("my-project", "vscode")).toBeNull();
        expect(buildIdeFileUrl("", "vscode")).toBeNull();
        expect(buildIdeFileUrl("\\\\server#frag\\share", "vscode")).toBeNull();
        expect(buildIdeFileUrl("\\\\user:pass@host\\share", "vscode")).toBeNull();
        expect(buildIdeFileUrl("\\\\host with spaces\\share", "vscode")).toBeNull();
        expect(buildIdeFileUrl("/tmp/\uD800", "vscode")).toBeNull();
    });
});

describe("buildFileUrl", () => {
    it.each([
        {
            label: "spaces, non-ASCII, #, ?, and %",
            path: "/Users/example/中文 project #1?%",
            expected: "file:///Users/example/%E4%B8%AD%E6%96%87%20project%20%231%3F%25"
        },
        {
            label: "a Windows drive path with forward slashes",
            path: "D:/工作/项目?x%25",
            expected: "file:///D:/%E5%B7%A5%E4%BD%9C/%E9%A1%B9%E7%9B%AE%3Fx%2525"
        },
        {
            label: "a UNC network path",
            path: "\\\\server\\share\\my project#1",
            expected: "file://server/share/my%20project%231"
        },
        {
            label: "a POSIX filename with literal backslashes",
            path: "/tmp/a\\b\\c",
            expected: "file:///tmp/a%5Cb%5Cc"
        }
    ])("builds a valid file URL for $label", ({ path, expected }) => {
        expect(buildFileUrl(path)).toBe(expected);
    });

    it.each(["", "relative/project", "C:", "C:project"])(
        "does not invent a file URL for an inapplicable path %j",
        (path) => {
            expect(buildFileUrl(path)).toBeNull();
        }
    );

    it.each([
        { label: "a # fragment", path: "\\\\server#fragment\\share" },
        { label: "userinfo", path: "\\\\user@server\\share" },
        { label: "a control character", path: "\\\\ser\x1bver\\share" }
    ])("fails closed for a UNC host containing $label", ({ path }) => {
        expect(buildFileUrl(path)).toBeNull();
    });

    it("encodes control characters instead of allowing them to terminate OSC 8", () => {
        const unsafePath = "/tmp/unsafe\x1b]8;;https://evil.test\x07";
        expect(buildFileUrl(unsafePath)).toBe("file:///tmp/unsafe%1B%5D8%3B%3Bhttps%3A//evil.test%07");
    });

    it("fails closed for a malformed Unicode path instead of throwing", () => {
        expect(buildFileUrl("/tmp/\uD800")).toBeNull();
    });
});
