// js/email-service.js - Handles PDF generation, Supabase Upload, and EmailJS integration

(function () {
    /**
     * Generates a PDF blob from rowData using the receipt template
     * @param {Array} rowData - Trip data array
     * @param {Object} options - { isEmailVersion: boolean, quality: number, scale: number }
     * @returns {Promise<Blob>} - PDF blob
     */
    window.generatePDFFromData = async function (rowData, options = {}) {
        const isEmail = options.isEmailVersion || false;
        const scale = options.scale || (isEmail ? 1.2 : 2);
        const quality = options.quality || (isEmail ? 0.7 : 0.9);

        if (typeof window.ensureTripProofLoaded === 'function') {
            await window.ensureTripProofLoaded(rowData);
        }

        if (!window.getTripReceiptContent) {
            console.error("getTripReceiptContent not found. Is docs-receipts.js loaded?");
            return null;
        }

        const { jsPDF } = window.jspdf;

        const container = document.createElement('div');
        container.id = 'temp-pdf-render';
        container.style.position = 'fixed';
        container.style.left = '-9999px';
        container.style.top = '0';
        container.style.width = '210mm'; 
        container.style.background = 'white';
        
        // Use a copy to avoid mutating the original rowData
        let contentData = [...rowData];
        
        // If it's a very large trip with many photos, we might still want to limit them for the PDF
        // But for now, we include everything as it's being uploaded to Supabase
        
        container.innerHTML = window.getTripReceiptContent(contentData, { hideDriverNotes: true, ...options });

        const style = document.createElement('style');
        style.textContent = `
            * { box-sizing: border-box; }
            #temp-pdf-render { font-family: 'Outfit', sans-serif; padding: 15mm 20mm; }
            .receipt-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #1e293b; padding-bottom: 15px; margin-bottom: 20px; }
            .receipt-header h1 { font-size: 1.8rem; margin: 0; font-weight: 900; }
            .receipt-header p { margin: 2px 0; }
            .receipt-section-title { background: #f8fafc; padding: 6px 12px; font-weight: 800; font-size: 0.75rem; margin-top: 18px; border-left: 5px solid #1e293b; color: #1e293b; text-transform: uppercase; letter-spacing: 0.05em; }
            .receipt-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin-top: 12px; }
            .receipt-field { font-size: 0.85rem; }
            .receipt-field label { display: block; font-weight: 700; color: #64748b; font-size: 0.65rem; margin-bottom: 2px; text-transform: uppercase; }
            .receipt-field span { font-weight: 700; border-bottom: 1px dashed #cbd5e1; display: block; min-height: 1.4rem; padding-bottom: 2px; }
            .receipt-table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 0.85rem; }
            .receipt-table th { background: #1e293b; color: white; text-align: left; padding: 8px 10px; font-size: 0.75rem; }
            .receipt-table td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
            .receipt-total-row td { background: #f1f5f9; font-weight: 900; font-size: 1.1rem; }
            img { max-width: 100%; }
            .receipt-driver-note { display: none !important; }
            .receipt-signatures-wrapper { display: flex !important; flex-direction: row !important; justify-content: space-between; align-items: flex-end; gap: 48px; margin-top: 70px; width: 100%; }
            .signature-box { width: 45% !important; max-width: 45% !important; flex: 1; text-align: center; margin-top: 0; }
        `;
        container.appendChild(style);
        document.body.appendChild(container);

        try {
            const images = container.getElementsByTagName('img');
            await Promise.all(Array.from(images).map(img => {
                if (img.complete) return Promise.resolve();
                return new Promise(r => { img.onload = r; img.onerror = r; });
            }));

            const canvas = await html2canvas(container, {
                scale: 1.5, // High scale for clear text
                useCORS: true,
                logging: false,
                backgroundColor: '#ffffff'
            });

            const imgData = canvas.toDataURL('image/jpeg', 0.85); // Increased for better quality
            const pdf = new jsPDF({ compress: true, orientation: 'p', unit: 'mm', format: 'a4' });
            const pageWidth = pdf.internal.pageSize.getWidth();
            const imgWidth = pageWidth;
            const imgHeight = (canvas.height * pageWidth) / canvas.width;

            pdf.addImage(imgData, 'JPEG', 0, 0, imgWidth, imgHeight);

            // Add clickable links over images
            const pxToMm = imgWidth / container.clientWidth;
            const rectContainer = container.getBoundingClientRect();
            Array.from(images).forEach(img => {
                if (!img.src || img.src.startsWith('data:')) return; // Skip signatures
                const rectImg = img.getBoundingClientRect();
                const xPx = rectImg.left - rectContainer.left;
                const yPx = rectImg.top - rectContainer.top;
                
                const xMm = xPx * pxToMm;
                const yMm = yPx * pxToMm;
                const wMm = rectImg.width * pxToMm;
                const hMm = rectImg.height * pxToMm;

                pdf.link(xMm, yMm, wMm, hMm, { url: img.src });
            });

            const blob = pdf.output('blob');
            console.log("PDF Generated. Size:", (blob.size / 1024).toFixed(2), "KB");
            return blob;
        } catch (err) {
            console.error("PDF Generation error:", err);
            return null;
        } finally {
            document.body.removeChild(container);
        }
    };

    /**
     * Sends the PDF receipt via EmailJS with a Supabase public link
     * @param {Array} rowData - Trip data array
     * @param {Blob} existingBlob - Optional existing blob
     */
    window.sendReceiptEmail = async function (rowData, existingBlob = null, companyOverride = null, extraParams = null) {
        let pdfBlob = existingBlob;
        
        try {
            if (typeof window.ensureTripProofLoaded === 'function') {
                await window.ensureTripProofLoaded(rowData);
            }
            // 1. Generate Receipt PDF (no photos)
            if (!pdfBlob) {
                if (window.getTripReceiptContent) {
                    const html = window.getTripReceiptContent(rowData, { excludePhotos: true, hideDriverNotes: true, companyOverride });
                    pdfBlob = await htmlToPDFBlob(html, 'p');
                } else {
                    pdfBlob = await window.generatePDFFromData(rowData, { isEmailVersion: true, scale: 1.5, quality: 0.8, excludePhotos: true });
                }
            }

            if (!pdfBlob) throw new Error("Could not generate PDF");

            // 2. Upload Receipt to Supabase Storage
            const tripId = rowData[0] || 'manual';
            const orderNo = rowData[5] || 'no-order';
            const ts = Date.now();
            
            const receiptUrl = await uploadPDFToSupabase(pdfBlob, `receipt_${orderNo}_${tripId}_${ts}.pdf`);
            console.log("Receipt PDF Public URL:", receiptUrl);

            // 3. Generate and Upload Photos PDF (if there are photos)
            const photosArray = rowData[55];
            const hasPhotos = Array.isArray(photosArray) && photosArray.length > 0;
            let photosUrl = receiptUrl; // Fallback to receipt link if no photos
            let pBlob = null;
            
            if (hasPhotos) {
                console.log('Generating Photos PDF (native)...');
                pBlob = await generateNativePhotosPDFBlob([rowData], { companyOverride });
                if (pBlob) {
                    photosUrl = await uploadPDFToSupabase(pBlob, `photos_${orderNo}_${tripId}_${ts}.pdf`);
                    console.log("Photos PDF Public URL:", photosUrl);
                }
            }

            // Convert PDFs to Base64 for EmailJS Attachments
            const blobToBase64 = (blob) => new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });

            const base64Recibo = await blobToBase64(pdfBlob);
            const base64Fotos = pBlob ? await blobToBase64(pBlob) : ''; // Empty if no photos

            // 4. Send Email via EmailJS
            const serviceId = localStorage.getItem('ejs_service_id');
            const templateId = localStorage.getItem('ejs_template_id') || 'template_3pi4xzv';
            const publicKey = localStorage.getItem('ejs_public_key');

            if (!serviceId || !templateId || !publicKey) {
                alert("EmailJS is not configured. Please go to Email Settings.");
                return;
            }

            emailjs.init(publicKey);
            
            return new Promise((resolve, reject) => {
                const templateParams = {
                    to_email: rowData[36],
                    customer_name: rowData[11],
                    order_no: orderNo,
                    date: rowData[1],
                    receipt_url: receiptUrl,
                    photos_url: photosUrl,
                    pdf_url: receiptUrl, // Fallback in case old template variable is used
                    adjunto_recibo: base64Recibo,
                    adjunto_fotos: base64Fotos,
                    document_type: (extraParams && extraParams.document_type) || 'INVOICE'
                };

                emailjs.send(serviceId, templateId, templateParams, publicKey).then(response => {
                    if (window.showToast) window.showToast("Email sent with active links and attachments!", "success");
                    else alert("Email sent successfully!");
                    resolve(response);
                }).catch(err => {
                    console.error('EmailJS Error:', err);
                    alert("Error sending email: " + (err.text || JSON.stringify(err)));
                    reject(err);
                });
            });

        } catch (err) {
            console.error("Critical Error in sendReceiptEmail:", err);
            alert("Failed to process email: " + err.message);
        }
    };

    // ── HELPER: render an offscreen HTML element, capture as PDF blob ──────────
    window.htmlToPDFBlob = async function htmlToPDFBlob(htmlContent, orientation = 'p') {
        const { jsPDF } = window.jspdf;

        const container = document.createElement('div');
        container.style.cssText = 'position:absolute;left:0;top:0;width:800px;z-index:-9999;pointer-events:none;background:white;';
        container.innerHTML = htmlContent;

        const style = document.createElement('style');
        style.textContent = `
            * { box-sizing: border-box; }
            body { margin: 0; }
            img { max-width: 100%; }
            .receipt-header { display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1e293b;padding-bottom:15px;margin-bottom:20px; }
            .receipt-header h1 { font-size:1.8rem;margin:0;font-weight:900; }
            .receipt-header p { margin:2px 0; }
            .receipt-section-title { background:#f8fafc;padding:6px 12px;font-weight:800;font-size:0.75rem;margin-top:18px;border-left:5px solid #1e293b;color:#1e293b;text-transform:uppercase;letter-spacing:0.05em; }
            .receipt-grid-3 { display:grid;grid-template-columns:repeat(3,1fr);gap:15px;margin-top:12px; }
            .receipt-field { font-size:0.85rem; }
            .receipt-field label { display:block;font-weight:700;color:#64748b;font-size:0.65rem;margin-bottom:2px;text-transform:uppercase; }
            .receipt-field span { font-weight:700;border-bottom:1px dashed #cbd5e1;display:block;min-height:1.4rem;padding-bottom:2px; }
            .receipt-table { width:100%;border-collapse:collapse;margin-top:12px;font-size:0.85rem; }
            .receipt-table th { background:#1e293b;color:white;text-align:left;padding:8px 10px;font-size:0.75rem; }
            .receipt-table td { padding:8px 10px;border-bottom:1px solid #e2e8f0; }
            .receipt-total-row td { background:#f1f5f9;font-weight:900;font-size:1.1rem; }
            .receipt-driver-note { display: none !important; }
            .receipt-signatures-wrapper { display:flex !important; flex-direction:row !important; justify-content:space-between; align-items:flex-end; gap:48px; margin-top:70px; width:100%; }
            .signature-box { width:45% !important; max-width:45% !important; flex:1; text-align:center; margin-top:0; }
        `;
        container.appendChild(style);
        document.body.appendChild(container);

        try {
            // Wait for images to load
            const images = container.getElementsByTagName('img');
            await Promise.all(Array.from(images).map(img => {
                if (img.complete) return Promise.resolve();
                return new Promise(r => { img.onload = r; img.onerror = r; });
            }));

            const canvas = await html2canvas(container, {
                scale: 1.2, // Balanced scale for quality and size
                useCORS: true,
                logging: false,
                backgroundColor: '#ffffff',
                windowWidth: 800,
                width: 800
            });

            const imgData = canvas.toDataURL('image/jpeg', 0.6); // Balanced quality JPEG to stay under 500Kb limit
            const pdf     = new jsPDF({ compress: true, orientation: orientation, unit: 'mm', format: 'a4' });
            const pw      = pdf.internal.pageSize.getWidth();
            const ph      = pdf.internal.pageSize.getHeight();
            const iw      = pw;
            const ih      = (canvas.height * pw) / canvas.width;
            const margin  = 5;
            const usable  = ph - margin * 2;

            if (ih <= usable) {
                pdf.addImage(imgData, 'JPEG', 0, margin, iw, ih);
            } else {
                const pages = Math.ceil(ih / usable);
                for (let pg = 0; pg < pages; pg++) {
                    if (pg > 0) pdf.addPage();
                    const yo = margin - pg * usable;
                    pdf.addImage(imgData, 'JPEG', 0, yo, iw, ih);
                    pdf.setFillColor(255, 255, 255);
                    if (pg > 0) pdf.rect(0, 0, pw, margin, 'F');
                    const ov = yo + ih - ph + margin;
                    if (ov > 0) pdf.rect(0, ph - margin, pw, margin + 1, 'F');
                }
            }

            // Add clickable links over images
            const pxToMm = iw / container.clientWidth;
            const rectContainer = container.getBoundingClientRect();
            Array.from(images).forEach(img => {
                if (!img.src || img.src.startsWith('data:')) return; // Skip signatures
                const rectImg = img.getBoundingClientRect();
                const xPx = rectImg.left - rectContainer.left;
                const yPx = rectImg.top - rectContainer.top;
                
                const xMm = xPx * pxToMm;
                const yMmAll = yPx * pxToMm;
                const wMm = rectImg.width * pxToMm;
                const hMm = rectImg.height * pxToMm;

                const startPage = Math.floor(yMmAll / usable);
                const yoOnPage = margin + (yMmAll % usable);

                // Check if page exists before setting
                if (startPage < Math.ceil(ih / usable)) {
                    pdf.setPage(startPage + 1);
                    pdf.link(xMm, yoOnPage, wMm, hMm, { url: img.src });
                }
            });

            return pdf.output('blob');
        } finally {
            document.body.removeChild(container);
        }
    }

    // Native, highly optimized PDF generation specifically for photos
    // This bypasses html2canvas entirely and draws compressed images directly onto the PDF
    async function generateNativePhotosPDFBlob(rows, options = {}) {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({ compress: true, orientation: 'p', unit: 'mm', format: 'a4' });
        
        let isJrSuperCrane = false;
        if (options.companyOverride === 'JR SUPER CRANE' || options.companyOverride === 'JR_SUPER_CRANE') {
            isJrSuperCrane = true;
        }
        const companyName = isJrSuperCrane ? 'JR SUPER CRANE INC' : 'RP TULIPAN TRANSPORT INC';
        
        const pw = pdf.internal.pageSize.getWidth();
        const ph = pdf.internal.pageSize.getHeight();
        const margin = 15;
        let yPos = margin;

        const loadAndResizeImage = (url) => new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'Anonymous';
            img.onload = () => {
                // Resize to max width 1200px for high quality
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;
                const maxWidth = 1200;
                if (width > maxWidth) {
                    height = (maxWidth / width) * height;
                    width = maxWidth;
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                // High quality compression
                resolve({ 
                    data: canvas.toDataURL('image/jpeg', 0.85), 
                    w: width, 
                    h: height,
                    ratio: height / width
                });
            };
            img.onerror = () => resolve(null);
            img.src = url;
        });

        let hasAnyPhotos = false;

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const photos = row[55] || [];
            if (!photos || photos.length === 0) continue;
            
            hasAnyPhotos = true;
            const orderNo = (row[5] && row[5] !== '---') ? row[5] : '';
            const dateStr = window.formatDateMMDDYYYY ? window.formatDateMMDDYYYY(row[1]) : (row[1] || '');

            if (i > 0) {
                pdf.addPage();
                yPos = margin;
            }

            // Draw header
            pdf.setFontSize(16);
            pdf.setTextColor(isJrSuperCrane ? 30 : 185, isJrSuperCrane ? 64 : 28, isJrSuperCrane ? 175 : 28); // Blue for JR, Red for RP
            pdf.setFont('helvetica', 'bold');
            pdf.text(companyName, margin, yPos);
            yPos += 8;
            pdf.setFontSize(12);
            pdf.setTextColor(30, 41, 59); // Slate 800
            pdf.text('DELIVERY EVIDENCE', margin, yPos);
            yPos += 6;
            pdf.setFontSize(10);
            pdf.setFont('helvetica', 'normal');
            pdf.text(`Order: ${orderNo}  |  Date: ${dateStr}`, margin, yPos);
            yPos += 10;
            
            pdf.setDrawColor(30, 41, 59);
            pdf.setLineWidth(0.5);
            pdf.line(margin, yPos, pw - margin, yPos);
            yPos += 10;

            // Draw images 2 per row
            const contentWidth = pw - (margin * 2);
            const imgDrawWidth = (contentWidth - 10) / 2; // 10mm gap
            
            let col = 0;
            for (let p = 0; p < photos.length; p++) {
                const imgInfo = await loadAndResizeImage(photos[p]);
                if (!imgInfo) continue;
                
                const imgDrawHeight = imgDrawWidth * imgInfo.ratio;
                
                if (yPos + imgDrawHeight > ph - margin) {
                    pdf.addPage();
                    yPos = margin;
                }
                
                const xPos = margin + (col * (imgDrawWidth + 10));
                pdf.addImage(imgInfo.data, 'JPEG', xPos, yPos, imgDrawWidth, imgDrawHeight);
                
                col++;
                if (col > 1) {
                    col = 0;
                    yPos += imgDrawHeight + 10;
                }
            }
        }
        
        if (!hasAnyPhotos) return null;

        const blob = pdf.output('blob');
        console.log('[Native Photos PDF] Size:', (blob.size / 1024).toFixed(2), 'KB');
        return blob;
    }

    // ── HELPER: upload a blob to Supabase and return public URL ──────────────
    async function uploadPDFToSupabase(blob, fileName) {
        const filePath = `invoices/${fileName}`;
        const { error: uploadError } = await db.storage
            .from('receipts')
            .upload(filePath, blob, { contentType: 'application/pdf', upsert: true });

        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = db.storage.from('receipts').getPublicUrl(filePath);
        return publicUrl;
    }

    /**
     * Sends 3 PDFs in a single email:
     *   1. Master Invoice (from billing-manager's rendered preview)
     *   2. Receipt WITHOUT photos
     *   3. Photos-only document
     * @param {Array[]} rows - Array of trip rows for the same order
     */
    window.sendThreePDFEmail = async function (rows, numPDFs = 3) {
        if (!rows || rows.length === 0) throw new Error('No row data provided');

        if (typeof window.ensureTripProofLoaded === 'function') {
            for (let i = 0; i < rows.length; i++) await window.ensureTripProofLoaded(rows[i]);
        }

        const mainRow = rows[0];
        const orderNo = (mainRow[5] || 'NO-ORDER').toString();
        const tripId  = mainRow[0] || 'manual';
        const ts      = Date.now();

        // Read the selected billing company from the UI selector
        const selectedCompany = (document.getElementById('mb-billing-company-select')?.value || 'RP TULIPAN TRANSPORT INC');
        const companyOverrideOpts = { companyOverride: selectedCompany };

        // ── 1. Master Invoice PDF ─────────────────────────────
        let invoiceBlob = null;
        if (numPDFs !== 4) {
            console.log('[3-PDF] Generating Master Invoice PDF...');
            invoiceBlob = await window.generateMasterInvoiceBlob();
            if (!invoiceBlob) throw new Error('Could not generate Master Invoice PDF');
        }

        // ── 2. Receipt (no photos) PDF ────────────────────────
        let receiptBlob = null;
        if (numPDFs >= 2) {
            console.log('[3-PDF] Generating Receipt (no photos) PDF...');
            if (window.getTripReceiptContent) {
                let combinedReceiptHtml = '';
                for (let i = 0; i < rows.length; i++) {
                    if (i > 0) {
                        combinedReceiptHtml += '<div style="height: 40px; background: #f1f5f9; margin: 40px 0; border-top: 2px dashed #94a3b8; border-bottom: 2px dashed #94a3b8; text-align: center; line-height: 40px; font-weight: bold; color: #64748b; font-family: sans-serif;">--- NEXT CONTAINER ---</div>';
                    }
                    combinedReceiptHtml += window.getTripReceiptContent(rows[i], { excludePhotos: true, ...companyOverrideOpts });
                }
                receiptBlob = await htmlToPDFBlob(combinedReceiptHtml, 'p');
            } else {
                // Fallback: use the standard PDF generator with no-photos flag
                receiptBlob = await window.generatePDFFromData(mainRow, { excludePhotos: true });
            }
            if (!receiptBlob) throw new Error('Could not generate Receipt PDF');
        }

        // ── 3. Photos-only PDF ────────────────────────────────
        let photosBlob = null;
        if (numPDFs >= 3) {
            console.log('[3-PDF] Generating Photos PDF (native)...');
            photosBlob = await generateNativePhotosPDFBlob(rows, companyOverrideOpts);
            
            if (!photosBlob) {
                console.log('No photos found for these orders, skipping photos PDF');
            }
        }

        // ── Upload all to Supabase ──────────────────────────
        console.log('[3-PDF] Uploading to Supabase...');
        const uploadPromises = [];
        if (invoiceBlob) uploadPromises.push(uploadPDFToSupabase(invoiceBlob,  `invoice_${orderNo}_${tripId}_${ts}.pdf`));
        else uploadPromises.push(Promise.resolve(null));
        
        if (receiptBlob) uploadPromises.push(uploadPDFToSupabase(receiptBlob,  `receipt_${orderNo}_${tripId}_${ts}.pdf`));
        else uploadPromises.push(Promise.resolve(null));
        
        if (photosBlob) uploadPromises.push(uploadPDFToSupabase(photosBlob,   `photos_${orderNo}_${tripId}_${ts}.pdf`));
        else uploadPromises.push(Promise.resolve(null));

        const [invoiceUrl, receiptUrl, photosUrl] = await Promise.all(uploadPromises);

        console.log('[3-PDF] Upload complete.', { invoiceUrl, receiptUrl, photosUrl });

        // Convert PDFs to Base64 for EmailJS Attachments
        const blobToBase64 = (blob) => new Promise((resolve, reject) => {
            if (!blob) return resolve('');
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });

        const base64Invoice = await blobToBase64(invoiceBlob);
        const base64Recibo = receiptBlob ? await blobToBase64(receiptBlob) : '';
        const base64Fotos = photosBlob ? await blobToBase64(photosBlob) : '';

        // ── Send via EmailJS ──────────────────────────────────
        const serviceId  = localStorage.getItem('ejs_service_id');
        const templateId = localStorage.getItem('ejs_invoice_template_id') || localStorage.getItem('ejs_template_id'); // Fallback if invoice template is missing
        const publicKey  = localStorage.getItem('ejs_public_key');

        if (!serviceId || !templateId || !publicKey) {
            alert('EmailJS is not configured. Please go to Email Settings.');
            return;
        }

        emailjs.init(publicKey);

        const templateParams = {
            to_email:      mainRow[36],
            customer_name: mainRow[11],
            order_no:      orderNo,
            date:          mainRow[1],
            invoice_url:   invoiceUrl,
            receipt_url:   receiptUrl,
            photos_url:    photosUrl,
            adjunto_invoice: base64Invoice, // Primary Invoice attached
            adjunto_recibo: base64Recibo,   // Driver Receipt attached
            adjunto_fotos: base64Fotos      // Native photos attached
        };

        const response = await emailjs.send(serviceId, templateId, templateParams, publicKey);
        console.log('[3-PDF] Email sent successfully:', response);

        // ── Auto-mark Invoice as SENT in Supabase ────────────
        try {
            console.log('[3-PDF] Marking invoice_sent = YES for order', orderNo, '...');

            // Update every trip row that belongs to this order
            const tripIds = rows.map(r => r[0]).filter(Boolean);
            const nowIso = new Date().toISOString();

            // Fire all updates in parallel
            await Promise.all(
                tripIds.map(id => {
                    const local = (window.combinedBillingTrips || []).find(t => t[0] === id)
                        || (window.currentTrips || []).find(t => t[0] === id);
                    const newCount = (parseInt(local && local[64]) || 0) + 1;
                    if (local) {
                        local[57] = 'YES';
                        local[63] = nowIso;
                        local[64] = newCount;
                    }
                    if (typeof window.stampReceivableLastSent === 'function') {
                        window.stampReceivableLastSent(id, nowIso, newCount);
                    }
                    const unfiltered = (window.allTripsUnfiltered || []).find(t => t[0] === id);
                    if (unfiltered) {
                        unfiltered[57] = 'YES';
                        unfiltered[63] = nowIso;
                        unfiltered[64] = newCount;
                    }
                    return db.from('trips').update({
                        invoice_sent: 'YES',
                        invoice_last_sent: nowIso,
                        invoice_reminder_count: newCount
                    }).eq('trip_id', id);
                })
            );

            if (typeof window.refreshInvoiceLastSentViews === 'function') window.refreshInvoiceLastSentViews();
            else if (window.renderBillingTable) window.renderBillingTable();

            console.log('[3-PDF] invoice_sent marked for', tripIds.length, 'trip(s).');
        } catch (markErr) {
            // Non-fatal: email was already sent, just log the warning
            console.warn('[3-PDF] Could not auto-mark invoice_sent:', markErr);
        }

        if (window.showToast) window.showToast('✅ Email sent & marked as invoiced!', 'success');
        return response;
    };

})();

