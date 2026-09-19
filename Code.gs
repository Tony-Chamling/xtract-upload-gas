/**********************************************************************
 *  XTRACT UPLOAD v3.0  -  Google Apps Script backend
 *  (v3.0 adds: BILLS read with Gemini 3.6 Flash at temperature 1.0, falling
 *   back to 2.5 Flash when 3.6 is out of its 20-a-day free quota, overloaded or
 *   retired; and a guard for the one misread left - the vendor name running on
 *   into the letterhead: the bill is re-read once, and if it happens again the
 *   name is cut back and the row flagged "Check vendor". Checklists and cards
 *   are unchanged (2.5). Includes v2.9 - so the same 5 sheet columns must be
 *   inserted before deploying.)
 *  (v2.9 adds: bill mode reads the seller's MSME/Udyam no., 2 phones, email
 *   and address into 5 NEW columns L..P, right after Vendor PAN - Bank Name
 *   onwards moves 5 columns right. Rows are written by POSITION, so the live
 *   "Uploads" tab must get the same 5 columns inserted BEFORE this is deployed.
 *   New header guard checkHeaders_: if a sheet's anchor columns are out of
 *   place, the write is REFUSED with a plain message instead of scrambling.)
 *  (v2.8 adds: Upload works in checklist mode too - frontend only, no server
 *   change; several selected files still become one request EACH.)
 *  (v2.7 adds: the duplicate scan reads only the key columns instead of every
 *   column of every row - bills 2 of 18, cards 5 of 20, full history still
 *   scanned. It ran inside the script-wide lock, so it stalled ALL modes.)
 *  (v2.6 adds: the photo link is written on the FIRST line item of an upload
 *   only - it used to repeat down every row and made the sheets heavy.)
 *  (v2.5 adds: the "Possible duplicate" / "Check GSTIN" flags now reach the
 *   PHONE as an amber tick, not just the sheet - the site person is the only
 *   one who can re-shoot a bill or stop a double-send.)
 *  (v2.4 added: auto-retry when the AI stops itself ("recitation guard"),
 *   plus an OCR rescue lane - Drive OCRs the saved photo to text and the
 *   AI reads the text - so staff almost never see a manual Retry.)
 *  (v2.3 added: "Possible duplicate" guard + "Check GSTIN"/"Check total" flags)
 *  Site staff snap bills / checklists / vendor cards -> Gemini reads
 *  them -> rows appear in your three Google Sheets.
 *
 *  HOW IT WORKS (so it is easy to debug):
 *   1. Phone sends the photo here (processInvoice / processChecklist /
 *      processCard - all three run the same shared engine below).
 *   2. We save the ORIGINAL photo to a Drive folder FIRST (never lost).
 *   3. Gemini reads the photo (forced to reply in machine-readable JSON).
 *   4. Every result row is written to the sheet in ONE call, guarded by
 *      a lock so two phones sending together can't scramble rows.
 *   5. If anything fails, an ERROR row says why - nothing is silent.
 *
 *  >>> FILL IN THE SETTINGS IN THE CONFIG BLOCK BELOW <<<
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

// 4) Which Gemini model reads the bills. v3.0: 3.6 Flash, measured on 5 real bills
//    (tools/bench_gemini.py, 2026-09-19): 58 fields right vs 10 for 2.5, 8/10 totals
//    vs 2/10, 5 s a bill vs 68 s. The FREE tier lets 3.6 read only 20 a day, so when
//    it is used up (or overloaded, or retired) the read goes to the backup model,
//    which has its own separate daily allowance.
var GEMINI_MODEL        = "gemini-3.6-flash";
var GEMINI_BACKUP_MODEL = "gemini-2.5-flash";
// Google: keep Gemini 3 at temperature 1.0 - lower values make it loop. Measured here:
// at 0 it looped on a bill and lost that bill's total; at 1.0, no loops.
var GEMINI_TEMP = 1.0;
// BILLS only. Checklists and cards were never benchmarked on 3.6 and would share the
// bills' 20-a-day allowance, so they keep exactly the v2.x setup (2.5, rising
// temperature on a recitation retry) until they get their own benchmark.
var BILL_AI   = { models: [GEMINI_MODEL, GEMINI_BACKUP_MODEL],
                  temps: [GEMINI_TEMP, GEMINI_TEMP, GEMINI_TEMP], rescueTemp: GEMINI_TEMP };
var LEGACY_AI = { models: ["gemini-2.5-flash"], temps: [0, 0.4, 0.8], rescueTemp: 0.2 };

// ===================================================================
//   You normally do not need to edit anything below this line.
// ===================================================================

var SHEET_TAB = "Uploads";

// Column order in the sheet (the "iron-solid" layout: who/when/status first).
var HEADERS = [
  "Upload ID", "Uploaded At", "Uploaded By", "Site", "Status",
  "Date", "Invoice No.", "Vendor Name", "Billed To",
  "Vendor GSTIN", "Vendor PAN",
  "Vendor MSME ID", "Vendor Phone 1", "Vendor Phone 2", "Vendor Email", "Vendor Address",
  "Bank Name", "A/c No.", "IFSC",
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
  ' "msme_id": "the seller MSME / Udyam registration number exactly as printed, e.g. UDYAM-WB-10-0012345, or an older Udyog Aadhaar number (else empty)",',
  ' "phone_1": "the seller first phone / mobile number as printed (else empty)",',
  ' "phone_2": "a second, different seller phone / mobile number if printed (else empty)",',
  ' "email": "the seller email address (else empty)",',
  ' "address": "the seller full postal address from the letterhead, on one line (else empty)",',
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
  "- msme_id, phone_1, phone_2, email and address are the SELLER's own details. Never",
  "  copy the buyer's (billed-to / ship-to) phone, email or address into them.",
  "- Never invent an MSME number: leave msme_id empty unless one is printed.",
  "- total = the grand total payable. Never use a phone number, pincode, GSTIN, or a line-item amount as the total."
].join("\n");

// Used when the staff send SEVERAL photos in one go - treated as the pages of
// ONE bill (e.g. a two-page invoice). We ask for a single combined record.
var BILL_MERGE_PROMPT = [
  "You are given SEVERAL photos that are the PAGES of ONE SINGLE invoice / bill",
  "(the same bill photographed across more than one page).",
  "Combine everything into ONE single invoice record.",
  "Reply with ONLY a JSON ARRAY containing EXACTLY ONE object with these keys:",
  "{",
  ' "date":"", "invoice_no":"", "vendor_name":"", "billed_to":"", "gstin":"",',
  ' "pan":"", "msme_id":"", "phone_1":"", "phone_2":"", "email":"", "address":"",',
  ' "bank_name":"", "account_no":"", "ifsc":"", "total":""',
  "}",
  "Rules:",
  "- Return an array with EXACTLY ONE object - never more than one.",
  "- msme_id (MSME / Udyam no.), phone_1, phone_2, email and address are the SELLER's",
  "  own details, never the buyer's. Leave any of them empty if not printed.",
  "- The grand total is the FINAL payable amount, usually on the last page.",
  "- Bank details are often on the last page; the vendor name on the first.",
  "- pan: if not printed, derive it from the GSTIN (its characters 3-12).",
  "- total: digits only, no commas or symbols. Read handwriting too."
].join("\n");

// Maps Gemini's JSON keys -> the sheet column headers.
var FIELD_MAP = {
  "date": "Date",
  "invoice_no": "Invoice No.",
  "vendor_name": "Vendor Name",
  "billed_to": "Billed To",
  "gstin": "Vendor GSTIN",
  "pan": "Vendor PAN",
  "msme_id": "Vendor MSME ID",
  "phone_1": "Vendor Phone 1",
  "phone_2": "Vendor Phone 2",
  "email": "Vendor Email",
  "address": "Vendor Address",
  "bank_name": "Bank Name",
  "account_no": "A/c No.",
  "ifsc": "IFSC",
  "total": "Total Invoice Amount"
};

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
  "- Do not skip any rows.",
  "- Output ONE object per task row and STOP after the last task on the form.",
  "- NEVER repeat a word or value to fill space. If a column (e.g. Department)",
  "  holds the same value for every row, simply put that value once in each row.",
  "- Keep the JSON compact; do not pad or duplicate rows."
].join("\n");

var CHECKLIST_FIELD_MAP = {
  "task":       "Task",
  "owner":      "Owner",
  "department": "Department",
  "deadline":   "Deadline",
  "status":     "Status"
};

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

// Used when the staff send SEVERAL photos in one go - treated as the front,
// back and extra sides of ONE SINGLE card. We ask for one combined record.
var CARD_MERGE_PROMPT = [
  "You are given SEVERAL photos that are different SIDES or VIEWS of ONE SINGLE",
  "business card (for example the front and the back, or a close-up of the phone",
  "numbers). They belong to the SAME company and the SAME person.",
  "Combine everything visible across ALL the photos into ONE single record.",
  "Reply with ONLY a JSON ARRAY containing EXACTLY ONE object, with these keys:",
  "{",
  '  "company_name":"", "brand_name":"", "category":"", "company_type":"",',
  '  "contact_person":"", "designation":"", "mobile_1":"", "mobile_2":"",',
  '  "landline":"", "contact_email":"", "company_email":"", "address":"", "website":""',
  "}",
  "Rules:",
  "- Return an array with EXACTLY ONE object - never more than one.",
  "- Merge the sides: if the front has the name and the back has an extra number,",
  "  put BOTH into the one record. If the same value appears on two sides, keep it once.",
  "- If two different mobile numbers appear, use mobile_1 and mobile_2.",
  "- Read exactly what is printed, including the country code and any handwriting.",
  "- If a field is nowhere on any side, use an empty string."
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


/** Serve the phone app page. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile("Index")
    .setTitle("Xtract Upload")
    .addMetaTag("viewport", "width=device-width, initial-scale=1, maximum-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}


// ================  THE SHARED ENGINE (one path for all 3 modes)  ================
// Each mode says: which sheet/tab/columns, what to ask Gemini, how one AI
// object becomes one row, and what to tell the phone. processUpload_ does
// the rest, identically for every mode.

var MODES = {

  bill: {
    idPrefix: "X-", idRand: true,
    sheetId: function () { return SHEET_ID; },
    tab: SHEET_TAB, headers: HEADERS,
    // v2.9 header guard: these must sit where HEADERS says (the 5 new columns' edges)
    anchors: ["Vendor PAN", "Vendor MSME ID", "Vendor Address", "Bank Name"],
    prompt: PROMPT, mergePrompt: BILL_MERGE_PROMPT, fieldKeys: Object.keys(FIELD_MAP),
    folderProp: "PHOTO_FOLDER_ID", folderName: "Xtract Invoice Photos",
    readFailMsg: "Could not read the bill - try a clearer file.",
    dup: { cols: ["Invoice No.", "Vendor Name"], require: "Invoice No." },
    ai: BILL_AI,                  // v3.0: 3.6 at 1.0, 2.5 as backup
    overflowKey: "vendor_name",   // v3.0: the field the AI can run on in (see overflowed_)
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(HEADERS);
      row[colOf_(HEADERS, "Upload ID")]   = (total > 1) ? (ctx.id + "-" + pad2_(n + 1)) : ctx.id;
      row[colOf_(HEADERS, "Uploaded At")] = ctx.when;
      row[colOf_(HEADERS, "Uploaded By")] = ctx.by;
      row[colOf_(HEADERS, "Site")]        = ctx.site;
      row[colOf_(HEADERS, "Status")]      = "Read - review";
      // Link on the FIRST line item only - the rest of an upload's rows stay blank.
      // Same photo repeated down 20 cells made the sheet heavy and unreadable; the
      // rows are still tied together by their shared Upload ID prefix.
      row[colOf_(HEADERS, "Photo Link")]  = (n === 0) ? ctx.photoLink : "";
      row[colOf_(HEADERS, "AI Raw")]      = JSON.stringify(data).slice(0, 5000);
      var fields = {};
      for (var key in FIELD_MAP) {
        var header = FIELD_MAP[key];
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        if (header === "Total Invoice Amount") val = fmtTotal_(val);
        row[colOf_(HEADERS, header)] = val;
        fields[header] = val;
      }
      // Sanity flags so the office reviews the risky rows first.
      var flags = [];
      if (!gstinLooksValid_(fields["Vendor GSTIN"])) flags.push("GSTIN");
      if (!fields["Total Invoice Amount"]) flags.push("total");
      // v3.0: the AI ran on into the letterhead on every try - keep its first line
      // (cut to VENDOR_MAX) instead of a 2,000-character cell, and flag the row.
      if (fields["Vendor Name"].length > VENDOR_MAX) {
        var vendor = fields["Vendor Name"].split("\n")[0].trim().slice(0, VENDOR_MAX).trim();
        row[colOf_(HEADERS, "Vendor Name")] = fields["Vendor Name"] = vendor;
        flags.push("vendor");
      }
      if (flags.length) row[colOf_(HEADERS, "Status")] = "Check " + flags.join(" & ");
      out.push(fields);
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(HEADERS);
      row[colOf_(HEADERS, "Upload ID")]   = ctx.id;
      row[colOf_(HEADERS, "Uploaded At")] = ctx.when;
      row[colOf_(HEADERS, "Uploaded By")] = ctx.by;
      row[colOf_(HEADERS, "Site")]        = ctx.site;
      row[colOf_(HEADERS, "Status")]      = "ERROR";
      row[colOf_(HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(HEADERS, "AI Raw")]      = String(raw).slice(0, 5000);
      row[colOf_(HEADERS, "Error")]       = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx, rows) {
      var warn = warnFrom_(rows, HEADERS);
      return { ok: true, id: ctx.id, status: warn || "Read - review", warn: warn,
               count: list.length, fields: out[0] };
    }
  },

  checklist: {
    idPrefix: "CL-", idRand: false,
    sheetId: function () { return CHECKLIST_SHEET_ID; },
    tab: CHECKLIST_TAB, headers: CHECKLIST_HEADERS,
    ai: LEGACY_AI,                // not benchmarked on 3.6 yet - see BILL_AI
    prompt: CHECKLIST_PROMPT, fieldKeys: Object.keys(CHECKLIST_FIELD_MAP),
    folderProp: "CHECKLIST_FOLDER_ID", folderName: "Xtract Checklist Photos",
    readFailMsg: "Could not read the checklist - try a clearer photo.",
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(CHECKLIST_HEADERS);
      row[colOf_(CHECKLIST_HEADERS, "Log ID")]              = ctx.id + "-" + pad2_(n + 1);
      row[colOf_(CHECKLIST_HEADERS, "Date")]                = ctx.dateStr;
      row[colOf_(CHECKLIST_HEADERS, "Submitted At")]        = ctx.when;
      row[colOf_(CHECKLIST_HEADERS, "Process Coordinator")] = ctx.by;
      // First line item only - see the note in bill.row. Rows share the Log ID prefix.
      row[colOf_(CHECKLIST_HEADERS, "Photo Link")]          = (n === 0) ? ctx.photoLink : "";
      row[colOf_(CHECKLIST_HEADERS, "AI Raw")]              = JSON.stringify(data).slice(0, 500);
      for (var key in CHECKLIST_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[colOf_(CHECKLIST_HEADERS, CHECKLIST_FIELD_MAP[key])] = val;
      }
      out.push({ status: String(data.status || "").trim() });
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(CHECKLIST_HEADERS);
      row[colOf_(CHECKLIST_HEADERS, "Log ID")]              = ctx.id;
      row[colOf_(CHECKLIST_HEADERS, "Date")]                = ctx.dateStr;
      row[colOf_(CHECKLIST_HEADERS, "Submitted At")]        = ctx.when;
      row[colOf_(CHECKLIST_HEADERS, "Process Coordinator")] = ctx.by;
      row[colOf_(CHECKLIST_HEADERS, "Status")]              = "ERROR";
      row[colOf_(CHECKLIST_HEADERS, "Photo Link")]          = ctx.photoLink;
      row[colOf_(CHECKLIST_HEADERS, "AI Raw")]              = String(raw).slice(0, 5000);
      row[colOf_(CHECKLIST_HEADERS, "Error")]               = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx) {
      var done = 0, notDone = 0;
      for (var i = 0; i < out.length; i++) {
        if (out[i].status === "Done") done++;
        if (out[i].status === "Not Done") notDone++;
      }
      return { ok: true, id: ctx.id, total: list.length, done: done, notDone: notDone };
    }
  },

  card: {
    idPrefix: "V-", idRand: false,
    sheetId: function () { return CARD_SHEET_ID; },
    tab: CARD_TAB, headers: CARD_HEADERS,
    ai: LEGACY_AI,                // not benchmarked on 3.6 yet - see BILL_AI
    prompt: CARD_PROMPT, mergePrompt: CARD_MERGE_PROMPT, fieldKeys: Object.keys(CARD_FIELD_MAP),
    folderProp: "CARD_FOLDER_ID", folderName: "Xtract Business Cards",
    readFailMsg: "Could not read the card - try a clearer photo.",
    dup: { cols: ["Company Name", "Contact Person"], require: "Company Name" },
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(CARD_HEADERS);
      row[colOf_(CARD_HEADERS, "Vendor ID")]   = (total > 1) ? (ctx.id + "-" + pad2_(n + 1)) : ctx.id;
      row[colOf_(CARD_HEADERS, "Captured At")] = ctx.when;
      row[colOf_(CARD_HEADERS, "Captured By")] = ctx.by;
      row[colOf_(CARD_HEADERS, "Status")]      = "New - review";
      // First line item only - see the note in bill.row. Rows share the Vendor ID prefix.
      row[colOf_(CARD_HEADERS, "Photo Link")]  = (n === 0) ? ctx.photoLink : "";
      row[colOf_(CARD_HEADERS, "AI Raw")]      = JSON.stringify(data).slice(0, 500);
      for (var key in CARD_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[colOf_(CARD_HEADERS, CARD_FIELD_MAP[key])] = val;
      }
      out.push({ company: String(data.company_name || "").trim(),
                 person:  String(data.contact_person || "").trim() });
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(CARD_HEADERS);
      row[colOf_(CARD_HEADERS, "Vendor ID")]   = ctx.id;
      row[colOf_(CARD_HEADERS, "Captured At")] = ctx.when;
      row[colOf_(CARD_HEADERS, "Captured By")] = ctx.by;
      row[colOf_(CARD_HEADERS, "Status")]      = "ERROR";
      row[colOf_(CARD_HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(CARD_HEADERS, "AI Raw")]      = String(raw).slice(0, 5000);
      row[colOf_(CARD_HEADERS, "Error")]       = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx, rows) {
      return { ok: true, id: ctx.id, count: list.length,
               warn: warnFrom_(rows, CARD_HEADERS),
               first: { company: out[0].company, person: out[0].person } };
    }
  }
};

// The three names the phone calls — unchanged forever.
function processInvoice(payload)   { return processUpload_("bill", payload); }
function processChecklist(payload) { return processUpload_("checklist", payload); }
function processCard(payload)      { return processUpload_("card", payload); }

function processUpload_(modeKey, payload) {
  var M = MODES[modeKey];
  try {
    if (!payload || payload.pin !== CREW_PIN) {
      return { ok: false, error: "Wrong PIN - ask the office for the correct one." };
    }
    // Accept either the new multi-photo shape (images: [{b64,mime,filename},...])
    // or the original single-photo shape (b64/mime/filename) - both still work.
    var imgs = (payload.images && payload.images.length)
      ? payload.images
      : (payload.b64 ? [{ b64: payload.b64, mime: payload.mime, filename: payload.filename }] : []);
    if (!imgs.length) {
      return { ok: false, error: "No photo received - please try again." };
    }
    var now = new Date();
    var ctx = {
      by:   String(payload.name || "").trim() || "(unknown)",
      site: String(payload.site || "").trim() || "(unspecified)",
      when:    Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm"),
      dateStr: Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy"),
      id: M.idPrefix + Utilities.formatDate(now, "GMT+5:30", "yyMMdd-HHmmss")
          + (M.idRand ? "-" + Math.floor(Math.random() * 90 + 10) : "")
    };
    // 1) EVERY photo to Drive FIRST — even if everything after this fails, the
    //    originals are never lost. Several photos go into ONE subfolder named
    //    after the upload, and the sheet gets that folder's SINGLE link —
    //    Sheets only makes a cell clickable when it holds exactly one URL.
    var baseFolder = getFolder_(M.folderProp, M.folderName);
    var dest = (imgs.length > 1) ? baseFolder.createFolder(ctx.id) : baseFolder;
    var links = [];
    for (var k = 0; k < imgs.length; k++) {
      var mimeK  = imgs[k].mime || "image/jpeg";
      var fnameK = imgs[k].filename || (ctx.id + "-" + pad2_(k + 1) + ".jpg");
      var blobK  = Utilities.newBlob(Utilities.base64Decode(imgs[k].b64), mimeK, fnameK);
      links.push(dest.createFile(blobK).getUrl());
    }
    ctx.photoLink = (imgs.length > 1) ? dest.getUrl() : links[0];

    // 2) Gemini reads ALL the photos in ONE request (enforced-JSON array reply).
    //    Several photos together = the sides/pages of the SAME item, so we switch
    //    to the mode's "merge" prompt to get ONE combined record back.
    var promptToUse = (imgs.length > 1 && M.mergePrompt) ? M.mergePrompt : M.prompt;
    var parts = [];
    for (var pj = 0; pj < imgs.length; pj++) {
      parts.push({ b64: imgs[pj].b64, mime: imgs[pj].mime || "image/jpeg" });
    }
    // v2.4: the AI sometimes stops itself mid-reply ("recitation guard" - it
    // thinks it is copying a document it has seen before; printed forms trigger
    // this at random). That is bad luck, not a bad photo, so we quietly retry,
    // up to 3 tries in all. Staff never see these retries.
    // v3.0: each mode's M.ai sets the models and the temperature of every try
    // (bills: 1.0 always, so each retry is a fresh sample). A fresh sample is what
    // breaks a recitation stop, and also a vendor name that ran on into the
    // letterhead (the one misread 3.6 still makes): that read is kept in reserve
    // and the bill is read ONCE more - a run-on tends to repeat on the same bill,
    // and every try spends the 20-a-day free allowance.
    var ai = M.ai;
    var g = null, raw = "", list = null, keep = null;
    for (var at = 0; at < ai.temps.length; at++) {
      g    = callGemini_(parts, promptToUse, arraySchema_(M.fieldKeys), ai, ai.temps[at]);
      raw  = g.text;
      list = tagModel_(parseInvoices_(raw), g, ai);
      if (list && list.length) {
        if (!overflowed_(M, list)) break;
        if (keep) break;              // ran on twice - stop spending the allowance
        keep = { list: list, raw: raw };
        continue;
      }
      if (g.finishReason !== "RECITATION") break;   // only the random stop is worth retrying
    }
    // It ran on every time (or a later try came back empty): use the run-on read.
    // The row builder cuts the name back and flags "Check vendor" - better than ERROR.
    if (keep && (!list || !list.length || overflowed_(M, list))) { list = keep.list; raw = keep.raw; }
    // Still nothing? OCR rescue: Drive converts the photo to text (Google's own
    // free OCR) and the AI reads the TEXT - no image in the request means the
    // recitation guard and image blocks cannot fire. Best-effort; never throws.
    if (!list || !list.length) {
      var rescued = tryOcrRescue_(M, imgs, promptToUse);
      if (rescued) { list = rescued.list; raw = rescued.raw; }
    }
    if (!list || !list.length) {
      // Nothing usable came back. Say WHY (stop reason) so the office isn't guessing,
      // and stamp the real reason into the row's Error cell (not the generic line).
      var why = readFailReason_(M, g.finishReason, raw);
      var er  = M.errorRow(ctx, raw || ("[no text returned] finishReason=" + (g.finishReason || "?")));
      er[colOf_(M.headers, "Error")] = why;
      appendRows_(M, [er]);
      return { ok: false, error: why };
    }

    // 3) Build every row, then write them all in ONE call.
    var rows = [], out = [];
    for (var n = 0; n < list.length; n++) rows.push(M.row(list[n], n, list.length, ctx, out));
    appendRows_(M, rows);
    // rows now carries whatever Status the sheet actually received - appendRows_
    // stamps "Possible duplicate" in there - so hand it to result() as well.
    return M.result(list, out, ctx, rows);

  } catch (err) {
    return { ok: false, error: String(err) };   // never crash silently
  }
}

// One batched write, guarded by a lock so two phones can't scramble rows.
function appendRows_(M, rows) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error("Sheet is busy - please try again in a moment.");
  }
  try {
    var ss = SpreadsheetApp.openById(resolveSheetId_(M.sheetId()));
    var sh = ss.getSheetByName(M.tab);
    if (!sh) sh = ss.insertSheet(M.tab);
    if (sh.getLastRow() === 0) { sh.appendRow(M.headers); sh.setFrozenRows(1); }
    checkHeaders_(M, sh);
    markDuplicates_(M, sh, rows);
    var safe = rows.map(function (r) { return r.map(safeCell_); });
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, M.headers.length).setValues(safe);
  } finally {
    lock.releaseLock();
  }
}

// v2.9: rows are written by POSITION, so if the sheet's columns have drifted
// from the code (columns not inserted after an update, inserted in the wrong
// place) every value would land under the wrong header with no error. Check a
// few ANCHOR headers first and refuse the write if they are out of place.
// Anchors only, compared ignoring case/spacing: the office has renamed some
// headers by hand ("PC", "Contact ") and that is fine - positions are what matter.
function checkHeaders_(M, sh) {
  var n = M.headers.length;
  var have = sh.getMaxColumns();
  if (have < n) {
    throw new Error("The sheet's columns don't match this app version - nothing was " +
      "written (the photo is saved). The sheet has only " + have + " columns; this " +
      "version needs " + n + ". Ask the office to fix the header row.");
  }
  var got = sh.getRange(1, 1, 1, n).getValues()[0];
  var names = [M.headers[0], "Error"].concat(M.anchors || []);
  var bad = [];
  for (var i = 0; i < names.length; i++) {
    var at = colOf_(M.headers, names[i]);
    if (normHeader_(got[at]) !== normHeader_(names[i])) {
      bad.push('"' + names[i] + '" should be in column ' + colLetter_(at));
    }
  }
  if (bad.length) {
    throw new Error("The sheet's columns don't match this app version - nothing was " +
      "written (the photo is saved). " + bad.join("; ") +
      ". Ask the office to fix the header row.");
  }
}

function normHeader_(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); }

function colLetter_(i) {   // 0 -> A, 25 -> Z, 26 -> AA
  var s = "";
  for (i = i + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s;
  return s;
}

// If a new row's key columns (e.g. Invoice No. + Vendor) already exist in the
// sheet - or twice in the same batch - stamp it "Possible duplicate" so the
// office checks before paying twice. Runs inside the lock, so it is race-safe.
function markDuplicates_(M, sh, rows) {
  if (!M.dup) return;
  // keyOf reads from a slice that may start partway across the sheet, so it takes
  // the slice's own starting column and subtracts it. offset 0 = a full-width row.
  var keyOf = function (arr, offset) {
    return M.dup.cols.map(function (h) {
      return String(arr[colOf_(M.headers, h) - offset] || "")
        .replace(/^'/, "").toLowerCase().replace(/\s+/g, " ").trim();
    }).join("|");
  };
  // Only the key columns are needed to build the key, so read just the span that
  // covers them instead of every column: bills read 2 of 18, cards 5 of 20. This
  // used to pull the whole sheet on EVERY upload, inside the lock - and because
  // the lock is script-wide, a slow bill scan stalled checklist and card writes
  // too. Full history is still scanned, so nothing stops being detected.
  var keyIdx = M.dup.cols.map(function (h) { return colOf_(M.headers, h); });
  var lo = Math.min.apply(null, keyIdx);
  var hi = Math.max.apply(null, keyIdx);
  var seen = {};
  if (sh.getLastRow() > 1) {
    var existing = sh.getRange(2, lo + 1, sh.getLastRow() - 1, hi - lo + 1).getValues();
    for (var e = 0; e < existing.length; e++) seen[keyOf(existing[e], lo)] = true;
  }
  var reqIdx = colOf_(M.headers, M.dup.require);
  var stIdx  = colOf_(M.headers, "Status");
  for (var r = 0; r < rows.length; r++) {
    if (rows[r][stIdx] === "ERROR") continue;          // error rows are not records
    var key = keyOf(rows[r], 0);                       // new rows are full-width
    if (String(rows[r][reqIdx] || "").trim()) {        // no key field -> can't judge
      if (seen[key]) rows[r][stIdx] = "Possible duplicate";
      seen[key] = true;
    }
  }
}

// GSTIN checksum - same algorithm as the vendor-quotation-analyzer oracle
// (2-digit state + PAN + entity + Z + check char; check char is a mod-36
// checksum over the first 14). Empty is fine; a non-empty GSTIN that fails
// the pattern or the checksum was misread or mistyped.
var GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
var GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
function gstinLooksValid_(raw) {
  var g = String(raw || "").toUpperCase().replace(/\s+/g, "");
  if (!g) return true;
  if (g.length !== 15 || !GSTIN_RE.test(g)) return false;
  var factor = 2, total = 0;
  for (var i = 13; i >= 0; i--) {
    var add = factor * GSTIN_CHARS.indexOf(g.charAt(i));
    factor = (factor === 2) ? 1 : 2;
    total += Math.floor(add / 36) + (add % 36);
  }
  return GSTIN_CHARS.charAt((36 - (total % 36)) % 36) === g.charAt(14);
}

function blankRowFor_(headers) {
  var r = [];
  for (var i = 0; i < headers.length; i++) r.push("");
  return r;
}

// Collect the warning Statuses the sheet actually received ("Possible duplicate",
// "Check GSTIN & total") so the PHONE can show them. The person holding the phone
// is the only one who can re-shoot a bad GSTIN or stop a double-send - the office
// sees the flag hours later. Returns "" when every row read cleanly.
var PLAIN_STATUS = { "Read - review": 1, "New - review": 1, "ERROR": 1, "": 1 };
function warnFrom_(rows, headers) {
  if (!rows || !rows.length) return "";
  var at = colOf_(headers, "Status"), seen = {}, out = [];
  for (var r = 0; r < rows.length; r++) {
    var s = String(rows[r][at] == null ? "" : rows[r][at]).trim();
    if (PLAIN_STATUS[s] || seen[s]) continue;
    seen[s] = true;
    out.push(s);
  }
  return out.join(" · ");
}

// ---------------------  the single Gemini caller  ---------------------
// v3.0: ai = the mode's settings (BILL_AI / LEGACY_AI); temp = this try's temperature.
// One read = the mode's main model, or its backup when the main one can't serve.
// "Can't serve" = out of today's free quota (a 429 naming a PerDay quota - no
// point waiting, switch at once), still busy after the waits (429/503), or
// retired (404). Anything else - a bad key (403), a bad request (400) - would
// fail on the backup too, so it throws as before.
// Once the main model is out, the rest of this upload goes straight to the backup
// (Apps Script resets this flag for every upload).
var mainOut_ = false;

function callGemini_(parts, prompt, schema, ai, temp) {
  var contentParts = [{ text: prompt }];
  for (var ci = 0; ci < parts.length; ci++) {
    contentParts.push({ inline_data: { mime_type: parts[ci].mime || "image/jpeg", data: parts[ci].b64 } });
  }
  var body = {
    contents: [{ parts: contentParts }],
    generationConfig: {
      temperature: temp,
      maxOutputTokens: 16384,                   // room for many bills / a long checklist
      thinkingConfig: { thinkingBudget: 0 },    // straight to the answer
      responseMimeType: "application/json",     // Gemini must reply pure JSON
      responseSchema: schema                    // ...matching this exact shape
    }
  };
  var hasBackup = ai.models.length > 1;
  var models = (mainOut_ && hasBackup) ? ai.models.slice(1) : ai.models;
  var perDay = 0, last = null;
  for (var m = 0; m < models.length; m++) {
    var r = callModel_(models[m], body);
    if (r.reply) { r.reply.model = models[m]; return r.reply; }
    last = r;
    if (r.perDay) perDay++;
    if (hasBackup && models[m] === ai.models[0]) mainOut_ = true;
  }
  if (perDay === models.length) {
    throw new Error("The free daily AI reading limit is used up - the photo is saved. " +
      "Send it again after 1:30 pm, when Google resets it.");
  }
  throw new Error("Gemini HTTP " + last.code + ": " + last.text.slice(0, 300));
}

// Tag rows read by the backup model, so the office can see it in AI Raw.
function tagModel_(list, g, ai) {
  if (list && g && g.model && g.model !== ai.models[0]) {
    for (var i = 0; i < list.length; i++) list[i]._model = g.model;
  }
  return list;
}

// v3.0: true when the AI ran on in the mode's overflowKey field (bills: the vendor
// name). Real firm names seen are up to ~60 characters; the run-ons 450-2,200.
var VENDOR_MAX = 100;
function overflowed_(M, list) {
  if (!M.overflowKey) return false;
  for (var i = 0; i < list.length; i++) {
    var v = list[i][M.overflowKey];
    if (String(v == null ? "" : v).trim().length > VENDOR_MAX) return true;
  }
  return false;
}

// One model: returns { reply } on 200, { code, text, perDay } when the backup should
// be tried, and throws on anything the backup could not fix either.
function callModel_(model, body) {
  var url = "https://generativelanguage.googleapis.com/v1beta/models/"
          + model + ":generateContent?key=" + GEMINI_API_KEY;
  var waits = [3, 6, 12, 20];   // free tier gets busy; be patient
  for (var i = 0; ; i++) {
    var resp = UrlFetchApp.fetch(url, {
      method: "post", contentType: "application/json",
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
    var code = resp.getResponseCode();
    if (code === 200) {
      var out = JSON.parse(resp.getContentText());
      var cands = out.candidates || [];
      if (!cands.length) {
        // No candidate at all = Google blocked the prompt/image itself.
        var pf = (out.promptFeedback && out.promptFeedback.blockReason) || "NO_CANDIDATES";
        return { reply: { text: "", finishReason: pf } };
      }
      var cand   = cands[0];
      var cparts = (cand.content && cand.content.parts) || [];
      var text   = cparts.map(function (p) { return p.text || ""; }).join("");
      // finishReason tells us MAX_TOKENS / SAFETY / RECITATION / STOP so callers
      // can explain a bad read instead of showing a blank "unreadable" message.
      return { reply: { text: text, finishReason: cand.finishReason || "" } };
    }
    var errText = resp.getContentText();
    // A daily cap will not lift in 41 s, and every retry counts against it.
    var perDay = code === 429 && /PerDay/.test(errText);
    if ((code === 503 || code === 429) && !perDay && i < waits.length) {
      Utilities.sleep(waits[i] * 1000);
      continue;
    }
    if (code === 429 || code === 503 || code === 404) return { code: code, text: errText, perDay: perDay };
    throw new Error("Gemini HTTP " + code + ": " + errText.slice(0, 300));
  }
}

// ------------------  v2.4 OCR rescue lane  ------------------
// When the photo itself won't read (recitation stops, image blocks), we OCR
// the photo with Google Drive's own free OCR (image/PDF -> temp Google Doc ->
// plain text -> Doc deleted) and ask Gemini to pull the same JSON fields out
// of the TEXT. Plain Drive REST calls with the script's own token - no new
// services to enable, no new permissions, so no re-auth surprise.
function tryOcrRescue_(M, imgs, promptToUse) {
  try {
    var texts = [];
    for (var i = 0; i < imgs.length; i++) {
      var t = driveOcrText_(imgs[i].b64, imgs[i].mime || "image/jpeg");
      if (t) texts.push((imgs.length > 1 ? "--- Photo " + (i + 1) + " ---\n" : "") + t);
    }
    var joined = texts.join("\n").trim();
    if (!joined) return null;
    var textPrompt = promptToUse
      + "\n\nNOTE: there is no photo this time. Below is OCR TEXT extracted from"
      + " the photo(s). Read the same fields from this text (it may contain OCR"
      + " mistakes - fix obvious ones like 0/O or 1/l):\n\n" + joined;
    var g = callGemini_([], textPrompt, arraySchema_(M.fieldKeys), M.ai, M.ai.rescueTemp);
    var list = tagModel_(parseInvoices_(g.text), g, M.ai);
    if (!list || !list.length) return null;
    for (var n = 0; n < list.length; n++) list[n]._src = "ocr";  // shows in AI Raw so the office knows
    return { list: list, raw: g.text };
  } catch (e) {
    return null;      // rescue is best-effort - the normal error path still runs
  }
}

// One image/PDF in, plain OCR text out (empty string when OCR fails).
// The multipart body is built as BYTES (header text + raw photo bytes + tail),
// the standard UrlFetchApp multipart pattern - no base64 tricks in transit.
function driveOcrText_(b64, mime) {
  var token = ScriptApp.getOAuthToken();
  var boundary = "xtractocr" + Date.now();
  var head = "--" + boundary + "\r\n"
    + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
    + JSON.stringify({ name: "xtract-ocr-temp", mimeType: "application/vnd.google-apps.document" }) + "\r\n"
    + "--" + boundary + "\r\n"
    + "Content-Type: " + mime + "\r\n\r\n";
  var tail = "\r\n--" + boundary + "--";
  var payload = Utilities.newBlob(head).getBytes()
    .concat(Utilities.base64Decode(b64), Utilities.newBlob(tail).getBytes());
  var up = UrlFetchApp.fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=en",
    { method: "post", contentType: "multipart/related; boundary=" + boundary,
      payload: payload, headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
  if (up.getResponseCode() < 200 || up.getResponseCode() >= 300) return "";
  var id = JSON.parse(up.getContentText()).id;
  var text = "";
  try {
    var ex = UrlFetchApp.fetch(
      "https://www.googleapis.com/drive/v3/files/" + id + "/export?mimeType=text/plain",
      { headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
    if (ex.getResponseCode() === 200) text = ex.getContentText();
  } finally {
    // Always sweep up the temp Doc, even when the export failed.
    UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + id,
      { method: "delete", headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
  }
  return String(text || "").trim();
}

// Turn a Gemini stop-reason into a plain-English message the office can act on.
function readFailReason_(M, reason, raw) {
  if (/^\s*\[\s*\]\s*$/.test(String(raw || "")))
    return "Nothing found in this photo — check you picked the right button (Bill / Checklist / Card).";
  if (reason === "MAX_TOKENS")
    return "The photo was too long or dense to read in one go — send ONE page at a time, or a clearer, straighter photo.";
  if (reason === "SAFETY" || reason === "PROHIBITED_CONTENT" || reason === "BLOCKLIST" || reason === "IMAGE_SAFETY")
    return "Google blocked this image. Try a different or clearer photo.";
  if (reason === "RECITATION")
    return "The AI kept stopping itself (recitation guard) even after 3 automatic "
         + "retries and an OCR rescue - send a clearer, straighter photo, or one page at a time.";
  if (!reason || reason === "NO_CANDIDATES" || reason === "NO_RESPONSE")
    return M.readFailMsg + " (the AI sent no reply — try again).";
  return M.readFailMsg + " (AI stopped early: " + reason + ").";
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
// (Kept as a safety net even though enforced-JSON makes failures rare.)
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
    } catch (e) { /* fall through to salvage */ }
  }
  // Salvage: if the array was cut off (MAX_TOKENS), recover every COMPLETE
  // {...} object we did receive, so a long read still returns partial rows.
  var objs = salvageObjects_(s);
  if (objs.length) return objs;
  var one = parseJson_(s);
  return one ? [one] : null;
}

// Scan text for complete top-level {...} objects (brace-balanced, string-aware)
// and JSON.parse each. Ignores an unterminated final object from truncation.
function salvageObjects_(s) {
  var out = [], depth = 0, start = -1, inStr = false, esc = false;
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; }
    else if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") {
      if (depth > 0 && --depth === 0 && start >= 0) {
        try { out.push(JSON.parse(s.slice(start, i + 1))); } catch (e) {}
        start = -1;
      }
    }
  }
  return out;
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

function colOf_(headers, name) { return headers.indexOf(name); }

// Stop Google Sheets treating a value as a formula. A phone number like
// "+91 98..." (or any text starting with = + - @) would otherwise show #ERROR!.
// A single leading apostrophe means "plain text" to Sheets and is not displayed.
function safeCell_(v) {
  var s = (v == null) ? "" : String(v);
  return /^[=+\-@]/.test(s) ? ("'" + s) : s;
}

// The exact JSON shape Gemini must reply with (an array of objects whose
// keys are the mode's field names, all strings).
function arraySchema_(fieldKeys) {
  var props = {};
  for (var i = 0; i < fieldKeys.length; i++) props[fieldKeys[i]] = { type: "STRING" };
  return { type: "ARRAY", items: { type: "OBJECT", properties: props } };
}

// Returns a usable Sheet ID for a mode, falling back to the Bills sheet
// if the mode's own ID was left blank or still a placeholder.
function resolveSheetId_(id) {
  var s = String(id || "").trim();
  if (!s || s.indexOf("PASTE-") === 0) return SHEET_ID;
  return s;
}

// One Drive folder per mode, created on first use and remembered.
function getFolder_(propKey, name) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(propKey);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder(name);
  props.setProperty(propKey, f.getId());
  return f;
}
