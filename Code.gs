/**********************************************************************
 *  XTRACT UPLOAD  -  Google Apps Script backend
 *  Site staff take a photo of a bill -> Gemini reads it -> a row is
 *  added to your Google Sheet.  Review the rows right in the Sheet.
 *
 *  HOW IT WORKS (so it is easy to debug):
 *   1. Phone sends the photo here (processInvoice).
 *   2. We save the ORIGINAL photo to a Drive folder.
 *   3. We add a row marked "Pending" (so nothing is ever lost).
 *   4. Gemini reads the photo and we fill the row -> "Read - review".
 *   5. If anything fails, the row says "ERROR" with the reason.
 *
 *  >>> FILL IN THE 4 SETTINGS IN THE CONFIG BLOCK BELOW <<<
 *  (Everything else you can leave as-is.)
 **********************************************************************/

// ======================  CONFIG - EDIT THESE  ======================

// 1) Your Gemini key from https://aistudio.google.com  (starts with AIza...)
//    This project is private to your Google account, so the key stays safe here.
var GEMINI_API_KEY = "PASTE-YOUR-GEMINI-KEY-HERE";

// 2) THREE separate Google Sheets - one per mode. Open each Sheet and copy
//    the long ID from the address bar:
//    docs.google.com/spreadsheets/d/THIS-LONG-PART-IS-THE-ID/edit
//    (If you leave a Checklist/Card ID blank, that mode falls back to the
//     Bills sheet, so nothing breaks - but the plan is 3 separate sheets.)
var SHEET_ID           = "17ZlM2FyRx5LPGFhgHnNOXRnePFGwlfFUZDrgwmJXbI4";       // 📄 Bill
var CHECKLIST_SHEET_ID = "14x9TYSDgYQCwu9SOVllu0zOkomN9NbgFmDc8sW-WSPY";   // ☑️ Checklist
var CARD_SHEET_ID      = "1TBd6GP5zAz0mKNmSwXZAw6l-A0HPz2OUIn_UKAGZpvA";      // 👤 Card

// 3) A simple PIN your site staff type once to use the app. Change anytime.
var CREW_PIN = "1234";

// 4) Which Gemini model reads the bills (flash is cheap & handled handwriting fine):
var GEMINI_MODEL = "gemini-2.5-flash";

// ===================================================================
//   You normally do not need to edit anything below this line.
// ===================================================================

var SHEET_TAB = "Uploads";

// Column order in the sheet (the "iron-solid" layout: who/when/status first).
var HEADERS = [
  "Upload ID", "Uploaded At", "Uploaded By", "Site", "Status",
  "Date", "Invoice No.", "Vendor Name", "Billed To",
  "Vendor GSTIN", "Vendor PAN", "Bank Name", "A/c No.", "IFSC",
  "Total Invoice Amount", "Photo Link", "AI Raw", "Error"
];

// The exact fields we ask Gemini to read (same as the desktop tool).
// The file may hold MORE THAN ONE bill (e.g. a multi-page PDF of separate
// invoices), so we ask for a JSON ARRAY - one object per distinct bill.
var PROMPT = [
  "You are reading a file that may contain ONE OR MORE vendor invoices / bills",
  "(usually Indian GST bills; they may be handwritten). A multi-page PDF often",
  "holds SEVERAL SEPARATE bills - treat each distinct bill as its own invoice.",
  "Reply with ONLY a JSON ARRAY (no commentary). Each element is one invoice",
  "object with exactly these keys:",
  "{",
  ' "date": "the bill date exactly as printed, e.g. 11/06/2026 (else empty)",',
  ' "invoice_no": "the invoice/bill number (else empty)",',
  ' "vendor_name": "the SELLER firm raising the bill - the business name in the letterhead (else empty)",',
  ' "billed_to": "the BUYER / customer the bill is addressed to (To / Buyer) (else empty)",',
  ' "gstin": "the seller 15-character GSTIN (else empty)",',
  ' "pan": "the seller PAN; if not printed, derive it from the GSTIN (its characters 3-12) (else empty)",',
  ' "bank_name": "seller bank name (else empty)",',
  ' "account_no": "seller bank account number (else empty)",',
  ' "ifsc": "seller IFSC code (else empty)",',
  ' "total": "the FINAL total payable after tax/round-off, digits only, no commas or symbols (else empty)"',
  "}",
  "Rules:",
  "- Return an ARRAY even if there is only one bill (an array with one object).",
  "- Make one object per SEPARATE bill. Do NOT merge two different bills, and do",
  "  NOT split a single bill that simply runs over several pages.",
  "- Read what is actually on the bill, including handwriting.",
  "- vendor_name is the issuer, NOT 'ORIGINAL FOR RECIPIENT' or similar print labels.",
  "- total = the grand total payable. Never use a phone number, pincode, GSTIN, or a line-item amount as the total."
].join("\n");

// Maps Gemini's JSON keys -> the sheet column headers.
var FIELD_MAP = {
  "date": "Date",
  "invoice_no": "Invoice No.",
  "vendor_name": "Vendor Name",
  "billed_to": "Billed To",
  "gstin": "Vendor GSTIN",
  "pan": "Vendor PAN",
  "bank_name": "Bank Name",
  "account_no": "A/c No.",
  "ifsc": "IFSC",
  "total": "Total Invoice Amount"
};


/** Serve the phone app page. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile("Index")
    .setTitle("Xtract Upload")
    .addMetaTag("viewport", "width=device-width, initial-scale=1, maximum-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}


/**
 * Called by the phone. payload = {pin, name, site, b64, mime, filename}.
 * Returns {ok:true, id, status, fields:{...}}  or  {ok:false, error}.
 */
function processInvoice(payload) {
  try {
    if (!payload || payload.pin !== CREW_PIN) {
      return { ok: false, error: "Wrong PIN - ask the office for the correct one." };
    }
    if (!payload.b64) {
      return { ok: false, error: "No photo received - please try again." };
    }

    var by   = String(payload.name || "").trim() || "(unknown)";
    var site = String(payload.site || "").trim() || "(unspecified)";
    var mime = payload.mime || "image/jpeg";
    var now  = new Date();
    var id   = "X-" + Utilities.formatDate(now, "GMT+5:30", "yyMMdd-HHmmss")
                    + "-" + Math.floor(Math.random() * 90 + 10);

    // 1) Save the original photo to Drive (never lost).
    var fname = payload.filename || (id + ".jpg");
    var blob  = Utilities.newBlob(Utilities.base64Decode(payload.b64), mime, fname);
    var file  = getPhotoFolder_().createFile(blob);
    var photoLink = file.getUrl();

    // 2) Add a "Pending" row immediately.
    var sh = getSheet_();
    var row = blankRow_();
    row[col_("Upload ID")]   = id;
    row[col_("Uploaded At")] = Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm");
    row[col_("Uploaded By")] = by;
    row[col_("Site")]        = site;
    row[col_("Status")]      = "Pending";
    row[col_("Photo Link")]  = photoLink;
    sh.appendRow(row);
    var rowIdx = sh.getLastRow();

    // 3) Let Gemini read the file. It returns an ARRAY of bills
    //    (a multi-page PDF can contain several separate invoices).
    var raw = callGemini_(payload.b64, mime);
    var list = parseInvoices_(raw);
    if (!list || !list.length) {
      setCell_(sh, rowIdx, "Status", "ERROR");
      setCell_(sh, rowIdx, "Error", "AI did not return readable data.");
      setCell_(sh, rowIdx, "AI Raw", String(raw).slice(0, 5000));
      return { ok: false, error: "Could not read the bill - try a clearer file." };
    }

    // 4) Write one row per bill. The first bill reuses the Pending row;
    //    any extra bills get their own rows, all sharing this PDF's link.
    var multi = list.length > 1;
    var firstFields = null;
    for (var n = 0; n < list.length; n++) {
      var data = list[n];
      var rIdx, rowId;
      if (n === 0) {
        rIdx  = rowIdx;
        rowId = multi ? (id + "-" + pad2_(1)) : id;
      } else {
        var extra = blankRow_();
        extra[col_("Uploaded At")] = Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm");
        extra[col_("Uploaded By")] = by;
        extra[col_("Site")]        = site;
        extra[col_("Photo Link")]  = photoLink;
        sh.appendRow(extra);
        rIdx  = sh.getLastRow();
        rowId = id + "-" + pad2_(n + 1);
      }
      setCell_(sh, rIdx, "Upload ID", rowId);

      var fields = {};
      for (var key in FIELD_MAP) {
        var header = FIELD_MAP[key];
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        if (header === "Total Invoice Amount") val = fmtTotal_(val);
        setCell_(sh, rIdx, header, val);
        fields[header] = val;
      }
      setCell_(sh, rIdx, "AI Raw", JSON.stringify(data).slice(0, 5000));
      setCell_(sh, rIdx, "Status", "Read - review");
      if (n === 0) firstFields = fields;
    }

    return { ok: true, id: id, status: "Read - review",
             count: list.length, fields: firstFields };

  } catch (err) {
    // Last-resort safety net: never crash silently.
    return { ok: false, error: String(err) };
  }
}


// -----------------------  Gemini call  -----------------------------

function callGemini_(b64, mime) {
  var url = "https://generativelanguage.googleapis.com/v1beta/models/"
          + GEMINI_MODEL + ":generateContent?key=" + GEMINI_API_KEY;
  var body = {
    contents: [{
      parts: [
        { text: PROMPT },
        { inline_data: { mime_type: mime, data: b64 } }
      ]
    }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,   // room for many bills from one multi-page PDF
      thinkingConfig: { thinkingBudget: 0 }   // straight to the answer
    }
  };
  var waits = [3, 6, 12, 20];   // seconds between retries (free tier gets busy)
  for (var i = 0; i <= waits.length; i++) {
    var resp = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
    var code = resp.getResponseCode();
    if (code === 200) {
      var out = JSON.parse(resp.getContentText());
      var cands = out.candidates || [];
      if (!cands.length) return "";
      var parts = (cands[0].content && cands[0].content.parts) || [];
      return parts.map(function (p) { return p.text || ""; }).join("");
    }
    if ((code === 503 || code === 429) && i < waits.length) {
      Utilities.sleep(waits[i] * 1000);
      continue;
    }
    throw new Error("Gemini HTTP " + code + ": " + resp.getContentText().slice(0, 300));
  }
  return "";
}


// -----------------------  small helpers  --------------------------

function parseJson_(txt) {
  if (!txt) return null;
  var m = String(txt).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

// Pull a list of bill objects out of Gemini's reply.
// Prefers a JSON array; falls back to a single object wrapped in a list.
function parseInvoices_(txt) {
  if (!txt) return null;
  var s = String(txt);
  var a = s.match(/\[[\s\S]*\]/);
  if (a) {
    try {
      var arr = JSON.parse(a[0]);
      if (Object.prototype.toString.call(arr) === "[object Array]") {
        var clean = arr.filter(function (o) { return o && typeof o === "object"; });
        if (clean.length) return clean;
      }
    } catch (e) { /* fall through to single-object */ }
  }
  var one = parseJson_(s);
  return one ? [one] : null;
}

function pad2_(n) {
  return (n < 10 ? "0" : "") + n;
}

function fmtTotal_(v) {
  var s = String(v == null ? "" : v).trim();
  if (!s) return "";
  var cleaned = s.replace(/[^\d.]/g, "");
  var n = parseFloat(cleaned);
  if (isNaN(n)) return s;
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(SHEET_TAB);
  if (!sh) sh = ss.insertSheet(SHEET_TAB);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function blankRow_() {
  var r = [];
  for (var i = 0; i < HEADERS.length; i++) r.push("");
  return r;
}

function col_(header) {
  return HEADERS.indexOf(header);              // 0-based, for the row array
}

function setCell_(sh, rowIdx, header, value) {
  sh.getRange(rowIdx, HEADERS.indexOf(header) + 1).setValue(value);
}

function getPhotoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("PHOTO_FOLDER_ID");
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* fall through */ }
  }
  var f = DriveApp.createFolder("Xtract Invoice Photos");
  props.setProperty("PHOTO_FOLDER_ID", f.getId());
  return f;
}


// ===================================================================
//  CHECKLIST MODE  –  Process Coordinator photos the paper form EOD.
//  Results go to a separate "Checklist Log" tab in the same Sheet.
// ===================================================================

var CHECKLIST_TAB = "Checklist Log";

var CHECKLIST_HEADERS = [
  "Log ID", "Date", "Submitted At", "Process Coordinator",
  "Task", "Owner", "Department", "Deadline", "Status",
  "Photo Link", "AI Raw", "Error"
];

var CHECKLIST_PROMPT = [
  "This is a photo of a printed daily accounting checklist form.",
  "The form has columns: Task Description | Owned By | Department | Deadline | Tick.",
  "Read every task row carefully.",
  "Return ONLY a JSON array — no commentary, no markdown. Each element is one task row:",
  "{",
  '  "task": "full task description text",',
  '  "owner": "name from the Owned By column",',
  '  "department": "department name",',
  '  "deadline": "deadline text e.g. EOD, T+1, Before 10:15 AM, On a need basis",',
  '  "status": "Done if there is any tick mark or handwriting in the Tick column; Not Done if blank"',
  "}",
  "Rules:",
  "- Include EVERY task row even if the Tick column is blank.",
  "- status must be exactly the word Done or Not Done — nothing else.",
  "- If task text is unclear, write your best reading followed by (unclear).",
  "- Return an array even if only one task is visible.",
  "- Do not skip any rows."
].join("\n");

var CHECKLIST_FIELD_MAP = {
  "task":       "Task",
  "owner":      "Owner",
  "department": "Department",
  "deadline":   "Deadline",
  "status":     "Status"
};

/**
 * Called by the phone when mode = "checklist".
 * payload = {pin, name, b64, mime, filename}
 * Returns {ok, id, total, done, notDone} or {ok:false, error}
 */
function processChecklist(payload) {
  try {
    if (!payload || payload.pin !== CREW_PIN) {
      return { ok: false, error: "Wrong PIN - ask the office for the correct one." };
    }
    if (!payload.b64) {
      return { ok: false, error: "No photo received - please try again." };
    }

    var by   = String(payload.name || "").trim() || "(unknown)";
    var mime = payload.mime || "image/jpeg";
    var now  = new Date();
    var dateStr = Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy");
    var timeStr = Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm");
    var id   = "CL-" + Utilities.formatDate(now, "GMT+5:30", "yyMMdd-HHmmss");

    // Save photo to Drive (always — even if AI fails, the paper is preserved).
    var fname  = payload.filename || (id + ".jpg");
    var blob   = Utilities.newBlob(Utilities.base64Decode(payload.b64), mime, fname);
    var photo  = getChecklistFolder_().createFile(blob);
    var photoLink = photo.getUrl();

    // Ask Gemini to read the checklist.
    var raw  = callGeminiWithPrompt_(payload.b64, mime, CHECKLIST_PROMPT);
    var list = parseInvoices_(raw);   // reuses the existing array parser

    var sh = getChecklistSheet_();

    if (!list || !list.length) {
      var errRow = blankChecklistRow_();
      errRow[clCol_("Log ID")]              = id;
      errRow[clCol_("Date")]                = dateStr;
      errRow[clCol_("Submitted At")]        = timeStr;
      errRow[clCol_("Process Coordinator")] = by;
      errRow[clCol_("Status")]              = "ERROR";
      errRow[clCol_("Photo Link")]          = photoLink;
      errRow[clCol_("AI Raw")]              = String(raw).slice(0, 5000);
      errRow[clCol_("Error")]               = "AI did not return readable data.";
      sh.appendRow(errRow);
      return { ok: false, error: "Could not read the checklist - try a clearer photo." };
    }

    var doneCount = 0, notDoneCount = 0;
    for (var n = 0; n < list.length; n++) {
      var data = list[n];
      var row  = blankChecklistRow_();
      row[clCol_("Log ID")]              = id + "-" + pad2_(n + 1);
      row[clCol_("Date")]                = dateStr;
      row[clCol_("Submitted At")]        = timeStr;
      row[clCol_("Process Coordinator")] = by;
      row[clCol_("Photo Link")]          = photoLink;
      row[clCol_("AI Raw")]              = JSON.stringify(data).slice(0, 500);

      for (var key in CHECKLIST_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[clCol_(CHECKLIST_FIELD_MAP[key])] = val;
        if (key === "status") {
          if (val === "Done")     doneCount++;
          if (val === "Not Done") notDoneCount++;
        }
      }
      sh.appendRow(row);
    }

    return { ok: true, id: id, total: list.length,
             done: doneCount, notDone: notDoneCount };

  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// Gemini call that accepts a custom prompt (bills use the global PROMPT;
// checklist uses CHECKLIST_PROMPT).
function callGeminiWithPrompt_(b64, mime, prompt) {
  var url = "https://generativelanguage.googleapis.com/v1beta/models/"
          + GEMINI_MODEL + ":generateContent?key=" + GEMINI_API_KEY;
  var body = {
    contents: [{
      parts: [
        { text: prompt },
        { inline_data: { mime_type: mime, data: b64 } }
      ]
    }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 0 }
    }
  };
  var waits = [3, 6, 12, 20];
  for (var i = 0; i <= waits.length; i++) {
    var resp = UrlFetchApp.fetch(url, {
      method: "post", contentType: "application/json",
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
    var code = resp.getResponseCode();
    if (code === 200) {
      var out   = JSON.parse(resp.getContentText());
      var cands = out.candidates || [];
      if (!cands.length) return "";
      var parts = (cands[0].content && cands[0].content.parts) || [];
      return parts.map(function (p) { return p.text || ""; }).join("");
    }
    if ((code === 503 || code === 429) && i < waits.length) {
      Utilities.sleep(waits[i] * 1000);
      continue;
    }
    throw new Error("Gemini HTTP " + code + ": " + resp.getContentText().slice(0, 300));
  }
  return "";
}

// Returns a usable Sheet ID for a mode, falling back to the Bills sheet
// if the mode's own ID was left blank or still a placeholder.
function resolveSheetId_(id) {
  var s = String(id || "").trim();
  if (!s || s.indexOf("PASTE-") === 0) return SHEET_ID;
  return s;
}

function getChecklistSheet_() {
  var ss = SpreadsheetApp.openById(resolveSheetId_(CHECKLIST_SHEET_ID));
  var sh = ss.getSheetByName(CHECKLIST_TAB);
  if (!sh) sh = ss.insertSheet(CHECKLIST_TAB);
  if (sh.getLastRow() === 0) {
    sh.appendRow(CHECKLIST_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function blankChecklistRow_() {
  return CHECKLIST_HEADERS.map(function () { return ""; });
}

function clCol_(header) {
  return CHECKLIST_HEADERS.indexOf(header);
}

function getChecklistFolder_() {
  var props = PropertiesService.getScriptProperties();
  var fid   = props.getProperty("CHECKLIST_FOLDER_ID");
  if (fid) {
    try { return DriveApp.getFolderById(fid); } catch (e) { }
  }
  var f = DriveApp.createFolder("Xtract Checklist Photos");
  props.setProperty("CHECKLIST_FOLDER_ID", f.getId());
  return f;
}


// ===================================================================
//  CARD MODE  –  Process Coordinator photos / uploads a business card.
//  Each card becomes a row in a "Vendor Directory" tab in the Sheet.
// ===================================================================

var CARD_TAB = "Vendor Directory";

var CARD_HEADERS = [
  "Vendor ID", "Captured At", "Captured By",
  "Company Name", "Brand / Trade Name", "Category", "Company Type",
  "Contact Person", "Designation",
  "Mobile 1", "Mobile 2", "Landline / Tel",
  "Contact Email", "Company Email", "Address", "Website",
  "Status", "Photo Link", "AI Raw", "Error"
];

var CARD_PROMPT = [
  "You are reading a photo that may contain ONE OR MORE business cards.",
  "Read the printed text on each card carefully (company logos, names, phone",
  "numbers, emails, addresses).",
  "Reply with ONLY a JSON ARRAY (no commentary, no markdown). Each element is",
  "one business card with exactly these keys:",
  "{",
  '  "company_name": "full company / firm name, e.g. Johnson Lifts Private Limited (else empty)",',
  '  "brand_name": "brand or trade name shown on the card, e.g. TnS (else empty)",',
  '  "category": "what they sell or do, e.g. Toughened Glass, Lifts, Pre-engineered Buildings (else empty)",',
  '  "company_type": "Private Limited / LLP / Proprietor etc. if stated (else empty)",',
  '  "contact_person": "the person named on the card (else empty)",',
  '  "designation": "their job title, e.g. Sales & Marketing (else empty)",',
  '  "mobile_1": "primary mobile number with country code if shown (else empty)",',
  '  "mobile_2": "second mobile number if a second one is printed (else empty)",',
  '  "landline": "landline or STD telephone number (else empty)",',
  '  "contact_email": "the individual person email if shown (else empty)",',
  '  "company_email": "a general company email like info@ or sales@ (else empty)",',
  '  "address": "full postal address as printed on the card (else empty)",',
  '  "website": "company website URL (else empty)"',
  "}",
  "Rules:",
  "- Return an ARRAY even if there is only one card (an array with one object).",
  "- Make one object per SEPARATE card. Do not merge two cards.",
  "- Read exactly what is printed, including the country code on phone numbers.",
  "- If a field is not on the card, use an empty string.",
  "- contact_person is a human name; company_name is the business."
].join("\n");

var CARD_FIELD_MAP = {
  "company_name":   "Company Name",
  "brand_name":     "Brand / Trade Name",
  "category":       "Category",
  "company_type":   "Company Type",
  "contact_person": "Contact Person",
  "designation":    "Designation",
  "mobile_1":       "Mobile 1",
  "mobile_2":       "Mobile 2",
  "landline":       "Landline / Tel",
  "contact_email":  "Contact Email",
  "company_email":  "Company Email",
  "address":        "Address",
  "website":        "Website"
};

/**
 * Called by the phone when mode = "card".
 * payload = {pin, name, b64, mime, filename}
 * Returns {ok, id, count, first:{company, person}} or {ok:false, error}
 */
function processCard(payload) {
  try {
    if (!payload || payload.pin !== CREW_PIN) {
      return { ok: false, error: "Wrong PIN - ask the office for the correct one." };
    }
    if (!payload.b64) {
      return { ok: false, error: "No photo received - please try again." };
    }

    var by   = String(payload.name || "").trim() || "(unknown)";
    var mime = payload.mime || "image/jpeg";
    var now  = new Date();
    var whenStr = Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm");
    var idBase  = "V-" + Utilities.formatDate(now, "GMT+5:30", "yyMMdd-HHmmss");

    // Save the card image to Drive (never lost, even if AI fails).
    var fname = payload.filename || (idBase + ".jpg");
    var blob  = Utilities.newBlob(Utilities.base64Decode(payload.b64), mime, fname);
    var photo = getCardFolder_().createFile(blob);
    var photoLink = photo.getUrl();

    var raw  = callGeminiWithPrompt_(payload.b64, mime, CARD_PROMPT);
    var list = parseInvoices_(raw);   // reuses the array parser

    var sh = getCardSheet_();

    if (!list || !list.length) {
      var errRow = blankCardRow_();
      errRow[cardCol_("Vendor ID")]   = idBase;
      errRow[cardCol_("Captured At")] = whenStr;
      errRow[cardCol_("Captured By")] = by;
      errRow[cardCol_("Status")]      = "ERROR";
      errRow[cardCol_("Photo Link")]  = photoLink;
      errRow[cardCol_("AI Raw")]      = String(raw).slice(0, 5000);
      errRow[cardCol_("Error")]       = "AI did not return readable data.";
      sh.appendRow(errRow);
      return { ok: false, error: "Could not read the card - try a clearer photo." };
    }

    var multi = list.length > 1;
    var firstCompany = "", firstPerson = "";
    for (var n = 0; n < list.length; n++) {
      var data = list[n];
      var row  = blankCardRow_();
      row[cardCol_("Vendor ID")]   = multi ? (idBase + "-" + pad2_(n + 1)) : idBase;
      row[cardCol_("Captured At")] = whenStr;
      row[cardCol_("Captured By")] = by;
      row[cardCol_("Status")]      = "New - review";
      row[cardCol_("Photo Link")]  = photoLink;
      row[cardCol_("AI Raw")]      = JSON.stringify(data).slice(0, 500);

      for (var key in CARD_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[cardCol_(CARD_FIELD_MAP[key])] = val;
      }
      sh.appendRow(row);
      if (n === 0) {
        firstCompany = String(data.company_name || "").trim();
        firstPerson  = String(data.contact_person || "").trim();
      }
    }

    return { ok: true, id: idBase, count: list.length,
             first: { company: firstCompany, person: firstPerson } };

  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function getCardSheet_() {
  var ss = SpreadsheetApp.openById(resolveSheetId_(CARD_SHEET_ID));
  var sh = ss.getSheetByName(CARD_TAB);
  if (!sh) sh = ss.insertSheet(CARD_TAB);
  if (sh.getLastRow() === 0) {
    sh.appendRow(CARD_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function blankCardRow_() {
  return CARD_HEADERS.map(function () { return ""; });
}

function cardCol_(header) {
  return CARD_HEADERS.indexOf(header);
}

function getCardFolder_() {
  var props = PropertiesService.getScriptProperties();
  var fid   = props.getProperty("CARD_FOLDER_ID");
  if (fid) {
    try { return DriveApp.getFolderById(fid); } catch (e) { }
  }
  var f = DriveApp.createFolder("Xtract Business Cards");
  props.setProperty("CARD_FOLDER_ID", f.getId());
  return f;
}

