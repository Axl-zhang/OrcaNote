import DOMPurify from "dompurify";
const htmlTags =
  "p br hr table thead tbody tr th td blockquote ul ol li pre code strong em del h1 h2 h3 h4 h5 h6 b i details summary".split(
    " ",
  );
export function clean(html: string, outputImages = false) {
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: outputImages ? [...htmlTags, "img"] : htmlTags,
    ALLOWED_ATTR: ["colspan", "rowspan", "align", ...(outputImages ? ["src", "alt"] : [])],
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  // Keep only embedded raster output. Assign indices before table pagination.
  let index = 0;
  for (const img of fragment.querySelectorAll("img")) {
    if (/^data:image\/(?:png|jpeg);base64,[a-z\d+/=\s]+$/i.test(img.getAttribute("src") || "")) {
      img.dataset.outputImageIndex = String(index++);
    } else img.remove();
  }
  for (const cell of fragment.querySelectorAll("[align]")) {
    if (!cell.matches("th,td") || !["left", "center", "right"].includes(cell.getAttribute("align") || ""))
      cell.removeAttribute("align");
  }
  const wrap = document.createElement("div");
  wrap.append(fragment);
  return wrap.innerHTML;
}
export function cleanSvg(input: string) {
  const svg = DOMPurify.sanitize(input, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: [
      "style",
      "foreignObject",
      "image",
      "use",
      "animate",
      "animateMotion",
      "animateTransform",
      "set",
      "a",
    ],
    FORBID_ATTR: ["style", "href", "xlink:href"],
    RETURN_DOM_FRAGMENT: true,
  });
  for (const node of svg.querySelectorAll("*"))
    for (const attr of [...node.attributes]) {
      if (
        /url\s*\(/i.test(attr.value) &&
        !/^url\(#[\w.-]+\)$/i.test(attr.value)
      )
        node.removeAttribute(attr.name);
    }
  const root = svg.querySelector("svg");
  return root ? new XMLSerializer().serializeToString(root) : "";
}
