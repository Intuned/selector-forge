import { afterEach, describe, expect, it } from "vitest";
import { generalizeArrayXpath } from "../../../lib/content/dom/arrayXpath";
import { computeXPath } from "../../../lib/content/dom/xpath";

/**
 * happy-dom cannot evaluate XPath, so these assert the exact strings. They are
 * evaluated in real Chromium separately.
 */

const SVG = "http://www.w3.org/2000/svg";
const MATH = "http://www.w3.org/1998/Math/MathML";

function html(tag: string, parent: Element): HTMLElement {
  const el = document.createElement(tag);
  parent.appendChild(el);
  return el;
}

function ns(uri: string, tag: string, parent: Element): Element {
  const el = document.createElementNS(uri, tag);
  parent.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("computeXPath: namespaces", () => {
  it("leaves ordinary HTML paths unchanged", () => {
    const div = html("div", document.body);
    html("div", document.body);
    const i = html("i", div);
    expect(computeXPath(i)).toBe("/html/body/div[1]/i");
  });

  it("writes SVG elements with local-name()", () => {
    const button = html("button", document.body);
    const svg = ns(SVG, "svg", button);
    expect(computeXPath(svg)).toBe('/html/body/button/*[local-name()="svg"]');
  });

  it("indexes same-named SVG siblings", () => {
    const svg = ns(SVG, "svg", document.body);
    const g1 = ns(SVG, "g", svg);
    const g2 = ns(SVG, "g", svg);
    ns(SVG, "path", g1);
    ns(SVG, "path", g2);
    const p2 = ns(SVG, "path", g2);
    expect(computeXPath(p2)).toBe(
      '/html/body/*[local-name()="svg"]/*[local-name()="g"][2]/*[local-name()="path"][2]'
    );
  });

  it("writes MathML elements with local-name()", () => {
    const math = ns(MATH, "math", document.body);
    const mi = ns(MATH, "mi", math);
    expect(computeXPath(mi)).toBe(
      '/html/body/*[local-name()="math"]/*[local-name()="mi"]'
    );
  });

  it("keeps the case of SVG names", () => {
    const svg = ns(SVG, "svg", document.body);
    const fo = ns(SVG, "foreignObject", svg);
    expect(computeXPath(fo)).toBe(
      '/html/body/*[local-name()="svg"]/*[local-name()="foreignObject"]'
    );
  });

  it("writes SVG parents of a foreignObject with local-name() and HTML plain", () => {
    const svg = ns(SVG, "svg", document.body);
    const fo = ns(SVG, "foreignObject", svg);
    const div = html("div", fo);
    const b = html("b", div);
    expect(computeXPath(b)).toBe(
      '/html/body/*[local-name()="svg"]/*[local-name()="foreignObject"]/div/b'
    );
  });

  it("indexes by local name like getXPathIndexInParent", () => {
    const svg = ns(SVG, "svg", document.body);
    const a1 = ns(SVG, "a", svg);
    ns(SVG, "a", svg);
    expect(computeXPath(a1)).toBe(
      '/html/body/*[local-name()="svg"]/*[local-name()="a"][1]'
    );
  });
});

describe("computeXPath: id quoting", () => {
  function pathForId(id: string): string | undefined {
    const div = html("div", document.body);
    div.setAttribute("id", id);
    return computeXPath(div);
  }

  it("keeps the double-quoted form for ordinary ids", () => {
    expect(pathForId("row-1")).toBe('//*[@id="row-1"]');
  });

  it("uses single quotes for an id with a double quote", () => {
    expect(pathForId('a"b')).toBe("//*[@id='a\"b']");
  });

  it("uses double quotes for an id with a single quote", () => {
    expect(pathForId("a'b")).toBe('//*[@id="a\'b"]');
  });

  it("uses concat() for an id with both quotes", () => {
    expect(pathForId(`a"b'c`)).toBe(`//*[@id=concat("a", '"', "b'c")]`);
    expect(pathForId(`"'`)).toBe(`//*[@id=concat('"', "'")]`);
    expect(pathForId(`'"'"`)).toBe(`//*[@id=concat("'", '"', "'", '"')]`);
  });

  it("writes backslashes and line breaks raw", () => {
    expect(pathForId("a\\b")).toBe('//*[@id="a\\b"]');
    expect(pathForId("a\nb")).toBe('//*[@id="a\nb"]');
    expect(pathForId("a\r\nb")).toBe('//*[@id="a\r\nb"]');
  });

  it("quotes optimized attributes the same way", () => {
    const btn = html("button", document.body);
    btn.setAttribute("data-testid", 'say "hi"');
    expect(computeXPath(btn, true, ["data-testid"])).toBe(
      `//*[@data-testid='say "hi"']`
    );
  });
});

describe("generalizeArrayXpath with icon paths", () => {
  it("turns two icon picks into one path matching every item", () => {
    const ul = html("ul", document.body);
    const paths: Element[] = [];
    for (let n = 0; n < 4; n++) {
      const li = html("li", ul);
      const btn = html("button", li);
      const svg = ns(SVG, "svg", btn);
      const path = ns(SVG, "path", svg);
      paths.push(path);
    }
    const picks = [computeXPath(paths[0])!, computeXPath(paths[2])!];
    expect(generalizeArrayXpath(picks)).toBe(
      '/html/body/ul/li/button/*[local-name()="svg"]/*[local-name()="path"]'
    );
  });

  it("generalizes when the varying segment is itself an SVG element", () => {
    const svg = ns(SVG, "svg", document.body);
    const circles = [0, 1, 2].map(() => ns(SVG, "circle", svg));
    expect(
      generalizeArrayXpath([
        computeXPath(circles[0])!,
        computeXPath(circles[2])!,
      ])
    ).toBe('/html/body/*[local-name()="svg"]/*[local-name()="circle"]');
  });
});
