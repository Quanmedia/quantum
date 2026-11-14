import { describe, it, expect } from "vitest";
import { parseStructured, previewText } from "./parse";
import { parseGifMessage } from "@/gif/api";
import { safeFileName } from "@/ui/components/FileMessage";

describe("parseStructured — wiadomości od innych uczestników są niezaufane", () => {
  it("plik bez mime/z błędnymi typami → zwykły tekst (wcześniej wywracał cały UI)", () => {
    expect(parseStructured('{"_q":"file","name":"x","size":1,"data":""}')).toBeNull();
    expect(parseStructured('{"_q":"file","id":"1","name":"x","mime":5,"size":1,"data":""}')).toBeNull();
    expect(parseStructured('{"_q":"voice","id":"1","dur":{},"mime":"audio/webm","data":""}')).toBeNull();
  });

  it("poprawny plik/głosówka przechodzą", () => {
    const f = '{"_q":"file","id":"1","name":"a.txt","mime":"text/plain","size":3,"data":"YWJj"}';
    expect(parseStructured(f)?._q).toBe("file");
    const v = '{"_q":"voice","id":"1","dur":2.5,"mime":"audio/webm","data":""}';
    expect(parseStructured(v)?._q).toBe("voice");
  });

  it("nieznany typ sygnału → null", () => {
    expect(parseStructured('{"_q":"signal","sid":"","from":"a","to":"*","type":"rm-rf"}')).toBeNull();
    expect(parseStructured('{"_q":"signal","sid":"","from":"a","to":"*","type":"ack","payload":{}}')?._q).toBe("signal");
  });

  it("previewText nie pokazuje surowego JSON-a na liście czatów", () => {
    expect(previewText('{"_q":"file","id":"1","name":"a.pdf","mime":"application/pdf","size":3,"data":"x"}')).toBe("[plik] a.pdf");
    expect(previewText('{"_q":"signal","sid":"1","from":"a","to":"b","type":"ice","payload":{}}')).toBe("");
    expect(previewText("zwykły tekst")).toBe("zwykły tekst");
  });
});

describe("GIF — tylko CDN GIPHY (ochrona przed pikselem śledzącym)", () => {
  it("akceptuje media*.giphy.com po https", () => {
    expect(parseGifMessage("[gif]https://media2.giphy.com/media/abc/200.gif?cid=1[/gif]")).toBe(
      "https://media2.giphy.com/media/abc/200.gif?cid=1",
    );
  });
  it("odrzuca obce hosty, http i javascript:", () => {
    expect(parseGifMessage("[gif]https://evil.example/pixel.gif[/gif]")).toBeNull();
    expect(parseGifMessage("[gif]http://media.giphy.com/a.gif[/gif]")).toBeNull();
    expect(parseGifMessage("[gif]javascript:alert(1)[/gif]")).toBeNull();
    expect(parseGifMessage("[gif]https://media.giphy.com.evil.example/a.gif[/gif]")).toBeNull();
  });
});

describe("safeFileName", () => {
  it("usuwa nadpisania kierunku tekstu i ścieżki", () => {
    expect(safeFileName("zdjecie‮gnp.exe")).toBe("zdjeciegnp.exe");
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
  });
});
