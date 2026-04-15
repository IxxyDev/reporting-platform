import { registerFormatter } from "./index.js";
import { xlsxFormatter } from "./xlsx.js";
import { pdfFormatter } from "./pdf.js";

registerFormatter(xlsxFormatter);
registerFormatter(pdfFormatter);
