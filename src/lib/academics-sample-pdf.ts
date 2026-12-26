// A synthetic handout used by the unconnected example and the API mock only.
export async function samplePdf(title: string) {
  const { PDFDocument, rgb, StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = rgb(.1, .16, .22);
  const green = rgb(.09, .4, .32);
  const isLab = title === "Pointers and arrays.pdf";
  const heading = title.replace(/\.pdf$/i, "");
  const topics = isLab ? ["A pointer stores an address", "An array stores adjacent values"] :
    ["Describe the main idea", "Work through an example"];
  for (const [index, topic] of topics.entries()) {
    const page = doc.addPage([612, 792]);
    page.drawText("SAMPLE READING   /   " + (index + 1) + " OF 2", { x: 48, y: 727, size: 11, font: bold, color: green });
    page.drawText(heading, { x: 48, y: 676, size: 30, font: bold, color });
    page.drawLine({ start: { x: 48, y: 651 }, end: { x: 564, y: 651 }, thickness: 1, color: green });
    page.drawText(topic, { x: 48, y: 609, size: 17, font: bold, color });
    page.drawText("Make a glossary of the central ideas before the tutorial.", { x: 48, y: 577, size: 13, color });
    page.drawText(isLab ? (index ? "If a is an array, a[i] and *(a + i) name the same element." :
      "Given int value = 7 and int *p = &value, write the value of *p.") :
      "Annotate this page with a worked example and a question.", { x: 48, y: 553, size: 13, color });
    page.drawText("Your notes", { x: 48, y: 480, size: 14, font: bold, color: green });
    for (let y = 450; y > 70; y -= 31) {
      page.drawLine({ start: { x: 48, y }, end: { x: 564, y }, thickness: .6, color: rgb(.82, .86, .88) });
    }
  }
  return doc.save();
}
