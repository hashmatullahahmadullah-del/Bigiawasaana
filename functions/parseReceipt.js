const functions = require("firebase-functions/v1");
const admin = require("firebase-admin");
const { defineSecret } = require("firebase-functions/params");
const { isAdminContext } = require("./shared");

if (!admin.apps.length) {
  admin.initializeApp();
}

const geminiApiKey = defineSecret("GEMINI_API_KEY");

exports.parseReceipt = functions
  .runWith({ timeoutSeconds: 120, memory: "256MB", secrets: [geminiApiKey] })
  .https.onCall(async (data, context) => {
    // Security Check: Only admins can parse receipts
    if (!isAdminContext(context)) {
      throw new functions.https.HttpsError("permission-denied", "Only administrators can parse receipts.");
    }

    const { storagePath } = data;

    if (!storagePath) {
      throw new functions.https.HttpsError("invalid-argument", "storagePath is required");
    }

    try {
      const bucketName = process.env.STORAGE_BUCKET || "bigi-awasaana-7b3ce.firebasestorage.app";
      const bucket = admin.storage().bucket(bucketName);
      // 1. Download image from Google Cloud Storage to a local buffer
      const file = bucket.file(storagePath);
      const [metadata] = await file.getMetadata();
      const mimeType = metadata.contentType || "image/webp";
      const [buffer] = await file.download();

      // 2. Initialize Gemini API
      const { GoogleGenAI } = require("@google/genai");
      const apiKey = process.env.GEMINI_API_KEY || (geminiApiKey && typeof geminiApiKey.value === "function" ? geminiApiKey.value() : "");
      const ai = new GoogleGenAI({ apiKey });

      // 3. Define the desired JSON schema for the output
      const schema = {
        type: "object",
        properties: {
          vendor: { type: "string" },
          purchaseDate: { type: "string", description: "ISO 8601 date string, e.g. '2023-10-25'" },
          category: { type: "string" },
          subtotal: { type: "number" },
          tax: { type: "number" },
          total: { type: "number" },
          needsReview: { type: "boolean" },
          rawOcrText: { type: "string", description: "All readable raw text lines from the receipt" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                rawText: { type: "string", description: "Raw line text from the receipt" },
                name: { type: "string", description: "Cleaned up name of the item" },
                quantity: { type: "number" },
                unitPrice: { type: "number" },
                lineTotal: { type: "number" },
                category: { type: "string" }
              },
              required: ["rawText", "name", "quantity", "unitPrice", "lineTotal"]
            }
          }
        },
        required: ["vendor", "items"]
      };

      const promptText = "Extract all receipt details accurately: vendor name, purchase date (YYYY-MM-DD), subtotal, sales tax, grand total, and a consolidated rawOcrText transcript. Itemize every purchase line with rawText, cleaned name, quantity (default 1), unitPrice, and lineTotal. Categorize items into: food_cogs (halal meat, poultry, produce, rice, flour, spices, oil, food ingredients), propane_utilities (propane tanks, fuel, gas), packaging_supplies (takeout containers, boxes, cups, bags, foil, cutlery), equipment_repairs (trailer/grill parts, tools, maintenance), or other. If the receipt is blurry, wrinkled or faded, set needsReview to true.";

      // 4. Call Gemini to parse the image with model fallback
      let response;
      try {
        response = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: [
            {
              role: 'user',
              parts: [
                { text: promptText },
                {
                  inlineData: {
                    data: buffer.toString("base64"),
                    mimeType: mimeType,
                  }
                }
              ]
            }
          ],
          config: {
            responseMimeType: "application/json",
            responseSchema: schema,
            temperature: 0.1,
          }
        });
      } catch (genErr) {
        console.warn("Primary gemini-2.5-flash error, falling back to gemini-2.0-flash:", genErr);
        response = await ai.models.generateContent({
          model: "gemini-2.0-flash",
          contents: [
            {
              role: 'user',
              parts: [
                { text: promptText },
                {
                  inlineData: {
                    data: buffer.toString("base64"),
                    mimeType: mimeType,
                  }
                }
              ]
            }
          ],
          config: {
            responseMimeType: "application/json",
            responseSchema: schema,
            temperature: 0.1,
          }
        });
      }

      const parsed = JSON.parse(response.text);

      const mapCategory = (cat) => {
        if (!cat) return 'other';
        const c = String(cat).toLowerCase().trim();
        if (['food_cogs', 'protein', 'produce', 'dry goods', 'meat', 'food', 'cogs', 'groceries'].includes(c)) return 'food_cogs';
        if (['propane_utilities', 'propane', 'gas', 'fuel', 'utilities'].includes(c)) return 'propane_utilities';
        if (['packaging_supplies', 'packaging', 'supplies', 'disposables', 'boxes'].includes(c)) return 'packaging_supplies';
        if (['equipment_repairs', 'equipment', 'repairs', 'maintenance'].includes(c)) return 'equipment_repairs';
        if (['commissary_rent', 'commissary', 'rent'].includes(c)) return 'commissary_rent';
        if (['vehicle_delivery', 'vehicle', 'delivery', 'hauling'].includes(c)) return 'vehicle_delivery';
        if (['permits_licenses', 'permits', 'licenses', 'permit'].includes(c)) return 'permits_licenses';
        if (['contract_labor', 'contractor', 'labor'].includes(c)) return 'contract_labor';
        if (['marketing_software', 'marketing', 'software', 'pos'].includes(c)) return 'marketing_software';
        return 'other';
      };

      const finalCategory = mapCategory(parsed.category);
      const normalizedItems = (parsed.items || []).map(it => ({
        rawText: it.rawText || it.name || '',
        name: it.name || 'Item',
        quantity: typeof it.quantity === 'number' && it.quantity > 0 ? it.quantity : 1,
        unitPrice: typeof it.unitPrice === 'number' ? it.unitPrice : 0,
        lineTotal: typeof it.lineTotal === 'number' ? it.lineTotal : ((it.quantity || 1) * (it.unitPrice || 0)),
        category: mapCategory(it.category || finalCategory)
      }));

      // 4.5. Smart Duplicate Detection
      if (parsed.total) {
        const duplicateCheck = await admin.firestore().collection("expenses")
          .where("total", "==", parsed.total)
          .get();
          
        let isDuplicate = false;
        let dupVendor = "";
        
        if (!duplicateCheck.empty) {
           for (const d of duplicateCheck.docs) {
              const data = d.data();
              // If it was created recently (within last 5 minutes), it's a double-upload double-click!
              const timeSinceCreated = data.createdAt ? Date.now() - data.createdAt.toMillis() : 9999999;
              
              const v1 = (parsed.vendor || "").toLowerCase().replace(/[^a-z0-9]/g, "");
              const v2 = (data.vendor || "").toLowerCase().replace(/[^a-z0-9]/g, "");
              const isVendorMatch = v1 && v2 && (v1.includes(v2) || v2.includes(v1) || v1 === v2);
              
              if (timeSinceCreated < 5 * 60 * 1000 && isVendorMatch) {
                 isDuplicate = true;
                 dupVendor = data.vendor;
                 break;
              } else if (isVendorMatch) {
                 let date1 = parsed.purchaseDate;
                 let date2 = null;
                 if (data.purchaseDate && typeof data.purchaseDate.toDate === 'function') {
                    const d2 = data.purchaseDate.toDate();
                    date2 = d2.getFullYear() + '-' + String(d2.getMonth() + 1).padStart(2, '0') + '-' + String(d2.getDate()).padStart(2, '0');
                 }
                 
                 if (date1 && date2 && date1 === date2) {
                    isDuplicate = true;
                    dupVendor = data.vendor;
                    break;
                 }
              }
           }
        }
        
        if (isDuplicate) {
          console.log("Duplicate receipt detected! Vendor:", dupVendor, "Total:", parsed.total);
          return { duplicate: true, vendor: dupVendor, total: parsed.total };
        }
      }

      // 5. Store in Firestore
      let purchaseTimestamp = null;
      let dateISO = new Date().toISOString().split('T')[0];

      if (parsed.purchaseDate) {
        const d = new Date(parsed.purchaseDate);
        if (!isNaN(d.getTime())) {
          purchaseTimestamp = admin.firestore.Timestamp.fromDate(d);
          dateISO = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
      }

      const parsedTotal = typeof parsed.total === 'number' ? parsed.total : (parseFloat(parsed.total) || 0);

      const docRef = await admin.firestore().collection("expenses").add({
        vendor: parsed.vendor || "Unknown Vendor",
        purchaseDate: purchaseTimestamp,
        date: dateISO,
        category: finalCategory,
        items: normalizedItems,
        subtotal: parsed.subtotal != null ? parsed.subtotal : null,
        tax: parsed.tax != null ? parsed.tax : null,
        total: parsedTotal,
        amount: parsedTotal,
        rawImageUrl: storagePath,
        receiptUrl: storagePath,
        storagePath: storagePath,
        rawOcrText: parsed.rawOcrText || "Parsed via Gemini Vision AI",
        status: "draft",
        isDeductible: true,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      return {
        id: docRef.id,
        storagePath,
        rawImageUrl: storagePath,
        receiptUrl: storagePath,
        ...parsed,
        category: finalCategory,
        items: normalizedItems
      };
    } catch (err) {
      console.error("parseReceipt error:", err);
      throw new functions.https.HttpsError("internal", "Failed to parse receipt: " + err.message);
    }
  });
