// docs-receipts.js - RP Tulipan Logistic

(function () {
    const docSelector = document.getElementById('doc-type-selector');
    const templates = {
        'delivery': document.getElementById('tpl-delivery'),
        'yard': document.getElementById('tpl-yard'),
        'sales': document.getElementById('tpl-sales')
    };

    const fieldGroups = {
        'delivery': document.querySelectorAll('.field-delivery'),
        'yard': document.querySelectorAll('.field-yard'),
        'sales': document.querySelectorAll('.field-sales')
    };

    window.currentDocTrip = null;

    function isDocsRobert() {
        const drvRef = (window.currentDriverNameRef || '').toUpperCase();
        const email = (window.userEmail || '').toLowerCase();
        return email === 'cortes410@aol.com' || drvRef === 'ROBERT CORTEZ' || drvRef === 'ROBER CORTES';
    }

    function canSeeDocsStaffFilters() {
        const role = (window.currentUserRole || '').toLowerCase();
        if (role !== 'driver') return true;
        return isDocsRobert();
    }

    window.applyDocsStaffFilterVisibility = function () {
        const show = canSeeDocsStaffFilters();
        const ids = [
            'docs-customer-dropdown',
            'docs-status-dropdown',
            'docs-payment-dropdown',
            'docs-order-search',
            'docs-source-dropdown',
            'docs-driver-dropdown'
        ];
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = show ? '' : 'none';
        });
    };

    function rebuildSelectOptions(sel, values, placeholder) {
        if (!sel) return;
        const currentVal = sel.value;
        const unique = [...new Set((values || []).map(v => String(v || '').trim()).filter(v => v && v !== '---'))]
            .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        sel.innerHTML = '<option value="">' + placeholder + '</option>';
        unique.forEach(name => {
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = name;
            sel.appendChild(opt);
        });
        if (currentVal && unique.some(n => n.toLowerCase() === currentVal.toLowerCase())) {
            const match = unique.find(n => n.toLowerCase() === currentVal.toLowerCase());
            sel.value = match || currentVal;
        }
    }

    window.rebuildDocsFilterPickers = function (trips) {
        const source = trips || window.docsTripsCache || window.currentTrips || [];
        const customers = source.map(t => t[11]);
        (window.currentCustomers || []).forEach(c => {
            if (c && c.name) customers.push(c.name);
        });
        rebuildSelectOptions(document.getElementById('docs-customer-dropdown'), customers, 'All Customers');
    };

    let docsFilterTimeout = null;
    window.applyDocsFiltersDebounced = function () {
        if (docsFilterTimeout) clearTimeout(docsFilterTimeout);
        docsFilterTimeout = setTimeout(() => {
            if (window.loadDocTrips) window.loadDocTrips(false);
        }, 250);
    };

    window.loadDocTrips = async function (force = false) {
        const today = new Date();
        const tomorrow = new Date(today);
        tomorrow.setDate(today.getDate() + 1);
        const tomorrowStr = tomorrow.toLocaleDateString('sv-SE');

        // Trigger silent tracking
        if (window.logActivity) {
            const lastLog = sessionStorage.getItem('last_tomorrow_docs_view_v350');
            if (lastLog !== tomorrowStr) {
                window.logActivity('VIEW_TOMORROW_ORDERS', `Driver viewed orders in Docs Center for ${tomorrowStr}`, tomorrowStr);
                sessionStorage.setItem('last_tomorrow_docs_view_v350', tomorrowStr);
            }
        }

        const docsDriverFilter = (document.getElementById('docs-driver-dropdown')?.value || '').toLowerCase();
        const docsStatusFilter = (document.getElementById('docs-status-dropdown')?.value || '');
        const docsPaymentFilter = (document.getElementById('docs-payment-dropdown')?.value || '');
        const docsCustomerFilter = (document.getElementById('docs-customer-dropdown')?.value || '').toLowerCase();
        const docsOrderFilter = (document.getElementById('docs-order-search')?.value || '').trim().toLowerCase();
        const fromDate = document.getElementById('trip-from-date')?.value;
        const toDate = document.getElementById('trip-to-date')?.value;
        const sourceFilter = document.getElementById('docs-source-dropdown')?.value || 'calendar';
        const list = document.getElementById('trip-list-scroll');
        if (!list) return;
        if (typeof window.applyDocsStaffFilterVisibility === 'function') {
            window.applyDocsStaffFilterVisibility();
        }

        if (sourceFilter === 'custom') {
            list.innerHTML = '<p style="text-align:center; padding: 20px; color: #64748b;"><i class="fas fa-spinner fa-spin"></i> Loading Custom Receipts...</p>';
            try {
                const sc = window.db || (typeof db !== 'undefined' ? db : (typeof supabase !== 'undefined' ? supabase : null));
                if (sc) {
                    const { data, error } = await sc.from('custom_receipts').select('*').order('created_at', { ascending: false });
                    list.innerHTML = '';
                    if (error) throw error;
                    
                    if (!data || data.length === 0) {
                        list.innerHTML = '<p style="text-align:center; padding: 20px; color: #64748b;">No custom receipts found.</p>';
                        return;
                    }
                    
                    const isAdminUser = typeof window.isAdmin === 'function'
                        ? window.isAdmin()
                        : (window.currentUserRole || '').toLowerCase().trim() === 'admin';

                    data.forEach(receipt => {
                        const div = document.createElement('div');
                        div.className = 'trip-item';
                        const compName = receipt.company === 'supercrane' ? 'JR Super Crane' : 'RP Tulipan';
                        const parsed = window.parseCustomReceiptContact
                            ? window.parseCustomReceiptContact(receipt.customer_contact)
                            : (function () {
                                try { return JSON.parse(receipt.customer_contact || '{}'); } catch (e) { return {}; }
                            })();
                        const isQuote = parsed.doc_type === 'quote';
                        const fin = window.parseCustomReceiptFinance
                            ? window.parseCustomReceiptFinance(receipt)
                            : { include: false };
                        const badge = isQuote
                            ? '<span style="font-size:0.7rem; font-weight:800; color:#d97706;">QUOTE</span>'
                            : (fin.include
                                ? '<span style="font-size:0.7rem; font-weight:800; color:#0369a1;">IN PROFIT / AR</span>'
                                : '<span style="font-size:0.7rem; font-weight:700; color:#64748b;">INVOICE · DOC ONLY</span>');
                        const safeId = String(receipt.id || '').replace(/'/g, '');
                        const delBtn = isAdminUser && safeId
                            ? `<button type="button" onclick="event.stopPropagation(); window.deleteCustomReceipt('${safeId}', event)" style="margin-top:8px; background:#fee2e2; color:#991b1b; border:none; border-radius:6px; padding:4px 10px; font-size:0.72rem; font-weight:800; cursor:pointer;"><i class="fas fa-trash-alt"></i> DELETE</button>`
                            : '';
                        div.innerHTML = `
                            <h4>Custom ${isQuote ? 'Quote' : 'Invoice'} · ${receipt.date}</h4>
                            <p style="font-weight:bold; color:#1e293b;">${receipt.customer_name || 'No Customer'}</p>
                            <p>${compName} | ${receipt.order_no || 'No Order#'}</p>
                            <p style="font-size:0.8rem; color:#16a34a; font-weight: bold;">Total: $${parseFloat(receipt.total || 0).toFixed(2)}</p>
                            <p style="margin:4px 0 0 0;">${badge}</p>
                            ${delBtn}
                        `;
                        div.onclick = () => {
                            if(window.viewCustomReceiptHistory) {
                                window.viewCustomReceiptHistory(receipt);
                            }
                        };
                        list.appendChild(div);
                    });
                }
            } catch (err) {
                console.error("Error fetching custom receipts:", err);
                list.innerHTML = '<p style="text-align:center; padding: 20px; color: #ef4444;">Error loading custom receipts.</p>';
            }
            return;
        }

        let sourceTrips = (!force && (window.docsTripsCache || window.currentTrips)) || [];
        if (force || !sourceTrips.length) {
            try {
                const fetchFn = (fromDate || toDate) && typeof getAllTrips === 'function'
                    ? getAllTrips(fromDate || null, toDate || null)
                    : getTrips();
                const data = await fetchFn;
                sourceTrips = (data || []).map(mapTripToArray);
                window.docsTripsCache = sourceTrips;
                if (!window.currentTrips || window.currentTrips.length === 0) {
                    window.currentTrips = sourceTrips.slice();
                } else {
                    const byId = new Map(window.currentTrips.map(t => [t[0], t]));
                    sourceTrips.forEach(t => byId.set(t[0], t));
                    window.currentTrips = Array.from(byId.values());
                }
            } catch (e) {
                console.error("Failed to load trips for Docs:", e);
                return;
            }
        }

        if (typeof window.rebuildDocsFilterPickers === 'function') {
            window.rebuildDocsFilterPickers(sourceTrips);
        }

        list.innerHTML = '';

        const sortedTrips = [...(sourceTrips || [])].sort((a, b) => {
            const da = ((a && a[1]) || '').toString();
            const db = ((b && b[1]) || '').toString();
            if (da !== db) return da.localeCompare(db);
            const getOrder = (trip) => {
                if (typeof window.getTripRouteStop === 'function') {
                    const n = window.getTripRouteStop(trip);
                    if (n) return n;
                }
                const note = trip[25] || '';
                const match = String(note).trim().match(/^(\d+)\./);
                return match ? parseInt(match[1], 10) : 999999;
            };
            return getOrder(a) - getOrder(b);
        });

        sortedTrips.forEach(trip => {
            const date = trip[1] || '';
            const cust = (trip[11] || '').toLowerCase();
            const drv = (trip[17] || '').toLowerCase();
            const orderStatus = (trip[41] || 'PENDING_PAYMENT').toString().toUpperCase();

            // Payment Status Calculation
            // Correct indices based on delivery-calendar.js rowData mapping
            const vY = parseFloat(trip[13]) || 0;
            const vRent = parseFloat(trip[14]) || 0;
            const vR = parseFloat(trip[18]) || 0;
            const vS = parseFloat(trip[20]) || 0;
            const takeTax = (trip[49] === true || trip[49] === 'true' || trip[49] === 'YES' || trip[49] === 'on' || trip[49] === 1);

            const clearY = (trip[30] === 'PAID' || vY <= 0.01);
            const clearRent = (trip[31] === 'PAID' || vRent <= 0.01);
            const clearR = (trip[32] === 'PAID' || vR <= 0.01);
            const clearS = (trip[33] === 'PAID' || vS <= 0.01);
            const clearTax = (!takeTax || trip[52] === 'PAID');

            const isFullyPaid = (clearY && clearR && clearS && clearRent && clearTax);

            const dropdownDriverMatch = !docsDriverFilter || drv === docsDriverFilter || drv.includes(docsDriverFilter);
            const orderNo = (trip[5] || '').toLowerCase();
            const dropdownCustomerMatch = !docsCustomerFilter || cust === docsCustomerFilter || cust.includes(docsCustomerFilter);
            const dropdownOrderMatch = !docsOrderFilter || orderNo.includes(docsOrderFilter);
            const dropdownStatusMatch = !docsStatusFilter || orderStatus === docsStatusFilter;
            
            let dropdownPaymentMatch = true;
            if (docsPaymentFilter === 'PAID') dropdownPaymentMatch = isFullyPaid;
            else if (docsPaymentFilter === 'PENDING') dropdownPaymentMatch = !isFullyPaid;

            const matchesDate = (!fromDate || date >= fromDate) && (!toDate || date <= toDate);

            // DRIVER: own trips, not complete, not past dates. Future stays in the list but locked.
            let roleDriverMatch = true;
            if (window.currentUserRole === 'driver') {
                const drvRef = (window.currentDriverNameRef || '').toUpperCase();
                const isRobert = isDocsRobert();

                const isComplete = (trip[41] === 'COMPLETE');
                const drvClean = drv.replace(/[^a-z0-9]/gi, '');
                const drvRefClean = drvRef.toLowerCase().replace(/[^a-z0-9]/gi, '');
                const nameMatch = isRobert || (drvClean.length > 0 && drvRefClean.length > 0 && (drvClean.includes(drvRefClean) || drvRefClean.includes(drvClean)));

                roleDriverMatch = nameMatch && !isComplete;
                if (roleDriverMatch && typeof window.driverDocsDateVisible === 'function') {
                    roleDriverMatch = window.driverDocsDateVisible(date);
                }
            }

            if (matchesDate && roleDriverMatch && dropdownDriverMatch && dropdownCustomerMatch && dropdownOrderMatch && dropdownStatusMatch && dropdownPaymentMatch) {
                const div = document.createElement('div');
                div.className = 'trip-item';
                div.dataset.tripid = trip[0] || '';
                if (window.currentDocTrip && window.currentDocTrip[0] === trip[0]) div.classList.add('active');
                const isDoingNow = typeof window.tripIsStarted === 'function' && window.tripIsStarted(trip);
                if (isDoingNow) div.classList.add('trip-doing-now');
                const doingBadge = (typeof window.driverStartBadgeHtml === 'function')
                    ? window.driverStartBadgeHtml(trip, true)
                    : '';
                const openBlock = (window.currentUserRole === 'driver' && typeof window.docsTripOpenBlock === 'function')
                    ? window.docsTripOpenBlock(trip)
                    : { ok: true };
                if (!openBlock.ok) {
                    div.classList.add('trip-route-locked');
                    if (openBlock.reason === 'future' || openBlock.reason === 'too_early') div.classList.add('trip-route-future');
                }
                const orderLabel = (typeof window.docsRouteLabel === 'function')
                    ? window.docsRouteLabel(trip)
                    : '';

                // --- Privacy Masking for Drivers ---
                const isDriver = (window.currentUserRole === 'driver');
                const displayCustomer = isDriver ? '********' : (trip[11] || 'No Cust');
                const displayCont = isDriver ? '********' : (trip[3] || 'No Cont');
                const displayDriver = (trip[17] || 'No Driver');
                const hideDetails = isDriver && (openBlock.reason === 'future' || openBlock.reason === 'too_early');
                const collectInfo = (!hideDetails && window.getCollectAtStop) ? window.getCollectAtStop(trip) : null;
                const collectChip = collectInfo
                    ? `<p style="margin-top:6px; font-size:0.7rem; font-weight:800; color:#92400e; background:#fffbeb; border:1px solid #f59e0b; border-radius:6px; padding:4px 6px;">
                            Collect at Stop: $${collectInfo.amount.toFixed(2)}
                       </p>`
                    : '';
                const pdfChip = (!hideDetails && trip[78])
                    ? `<p style="margin-top:6px; font-size:0.7rem; font-weight:800; color:#0f766e;"><i class="fas fa-file-pdf"></i> PDF attached</p>`
                    : '';
                const payChip = (!hideDetails && typeof window.stopPayChip === 'function') ? window.stopPayChip(trip) : { html: '' };
                const payChipHtml = payChip.html
                    ? `<p style="margin-top:6px;">${payChip.html}</p>`
                    : '';
                const truckLine = hideDetails
                    ? ''
                    : `<p style="font-size:0.55rem; color:#64748b;">Truck: ${trip[37] || 'N/A'} | Trailer: ${trip[38] || 'N/A'}</p>`;
                const lockHint = !openBlock.ok
                    ? `<p class="trip-route-lock-msg">${
                        openBlock.reason === 'too_early' ? 'Opens at 2:00 AM'
                        : (openBlock.reason === 'future' ? ('This trip is for ' + window.formatDateMMDDYYYY(trip[1]))
                        : (openBlock.reason === 'unnumbered' ? 'Waiting for office: set Stop #'
                        : (openBlock.reason === 'order' ? 'Finish the previous stop first' : 'Not available yet')))
                    }</p>`
                    : '';
                const escHtml = (s) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
                const rawPhone = (trip[23] && trip[23] !== '---') ? String(trip[23]).trim() : '';
                const telHref = rawPhone.replace(/[^\d+]/g, '');
                const phoneLine = rawPhone
                    ? `<p class="trip-card-phone"><i class="fas fa-phone"></i> ${
                        telHref.length >= 7
                            ? `<a href="tel:${escHtml(telHref)}" onclick="event.stopPropagation()">${escHtml(rawPhone)}</a>`
                            : escHtml(rawPhone)
                    }</p>`
                    : '';
                const rawNote = (trip[25] && trip[25] !== '---')
                    ? String(trip[25]).replace(/⟦MOVE\|p:[^|]+\|n:\d+⟧/g, '').trim()
                    : '';
                const noteLine = rawNote
                    ? `<p class="trip-card-note" title="${escHtml(rawNote)}"><i class="fas fa-sticky-note"></i> ${escHtml(rawNote)}</p>`
                    : '';

                div.innerHTML = `
                        <h4>${orderLabel}${trip[5] && trip[5] !== '---' ? 'Order ' + trip[5] : 'Trip'} · ${window.formatDateMMDDYYYY(trip[1])}${doingBadge}</h4>
                        <p style="font-weight:bold; color:#1e293b;">${displayDriver}</p>
                        ${lockHint}
                        ${hideDetails ? '' : `<p>${displayCont} | ${displayCustomer}</p>`}
                        ${truckLine}
                        ${phoneLine}
                        ${noteLine}
                        ${collectChip}
                        ${payChipHtml}
                        ${pdfChip}
                    `;
                div.onclick = () => {
                    if (typeof window.tryOpenDocsTrip === 'function') window.tryOpenDocsTrip(trip, div);
                    else fillReceiptFromTrip(trip, div);
                };
                list.appendChild(div);
            }
        });

        const openId = window.currentDocTrip && window.currentDocTrip[0];
        if (openId) {
            const fresh = sourceTrips.find(t => t[0] === openId);
            const el = list.querySelector('.trip-item[data-tripid="' + openId + '"]');
            if (fresh) {
                const block = (window.currentUserRole === 'driver' && typeof window.docsTripOpenBlock === 'function')
                    ? window.docsTripOpenBlock(fresh)
                    : { ok: true };
                if (block.ok) window.fillReceiptFromTrip(fresh, el);
            }
        }
        if (typeof window.syncDriverStartUI === 'function') window.syncDriverStartUI();
        if (typeof window.syncStopPayDocsUI === 'function') window.syncStopPayDocsUI();
    }

    window.fillReceiptFromTrip = async function (trip, el) {
        window.currentDocTrip = trip;
        document.querySelectorAll('.trip-item').forEach(i => i.classList.remove('active'));
        if (el) el.classList.add('active');

        // --- ON-DEMAND LOADING FOR DOCS ---
        if (trip && trip[0] && typeof window.getTripDetails === 'function') {
            const tripId = trip[0];
            const details = await window.getTripDetails(tripId);
            if (details && typeof mapTripToArray === 'function') {
                const fresh = mapTripToArray(details);
                fresh[87] = details.stop_pay_plan || fresh[87] || '';
                fresh[88] = details.stop_pay_result || fresh[88] || '';
                fresh[89] = details.stop_pay_result_at || fresh[89] || '';
                fresh[90] = details.stop_pay_result_by || fresh[90] || '';
                if (!Object.prototype.hasOwnProperty.call(details, 'needs_delivery_proof')) {
                    fresh[93] = trip[93];
                } else if (typeof window.parseNeedsDeliveryProof === 'function') {
                    fresh[93] = window.parseNeedsDeliveryProof(details.needs_delivery_proof, trip[93]);
                }
                window.currentDocTrip = fresh;
                trip = fresh;
                if (window.docsTripsCache) {
                    const i = window.docsTripsCache.findIndex(t => t[0] === tripId);
                    if (i !== -1) window.docsTripsCache[i] = fresh;
                }
            } else if (details) {
                trip[54] = details.signature || trip[54] || '';
                trip[55] = Array.isArray(details.photos) ? details.photos : (typeof details.photos === 'string' ? JSON.parse(details.photos) : (trip[55] || []));
                trip[56] = details.signature_driver || trip[56] || '';
                trip[78] = details.order_pdf_url || trip[78] || '';
                trip[79] = details.order_pdf_name || trip[79] || '';
                trip[80] = Array.isArray(details.order_pdf_signatures)
                    ? details.order_pdf_signatures
                    : (trip[80] || []);
                trip[87] = details.stop_pay_plan || trip[87] || '';
                trip[88] = details.stop_pay_result || trip[88] || '';
                trip[89] = details.stop_pay_result_at || trip[89] || '';
                trip[90] = details.stop_pay_result_by || trip[90] || '';
                if (details.route_stop != null) trip[92] = details.route_stop || '';
            }
            if (typeof window.hydrateStopPayOnTrip === 'function') window.hydrateStopPayOnTrip(window.currentDocTrip);
        }

        window.drawReceipt();
        window.renderTripPhotos();
        if (window.renderDocsOrderPdf) window.renderDocsOrderPdf();
        if (typeof window.syncDriverStartUI === 'function') window.syncDriverStartUI();
        if (typeof window.syncStopPayDocsUI === 'function') window.syncStopPayDocsUI();

        if (window.innerWidth <= 1024) {
            const paper = document.getElementById('receipt-a4');
            if (paper) {
                paper.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        // --- ACTIVITY LOGGING ---
        if (window.logActivity && trip && trip[1]) {
            const tripId = trip[0];
            const tripDate = trip[1]; // YYYY-MM-DD
            
            // Key must be per-USER per-TRIP so each driver gets their own log
            // Get current session email asynchronously to build the key
            if (db) {
                db.auth.getSession().then(({ data: { session } }) => {
                    const userEmail = session?.user?.email || 'unknown';
                    const sessionKey = `logged_view_${tripId}_${userEmail}`;
                    if (!sessionStorage.getItem(sessionKey)) {
                        window.logActivity('VIEW_TRIP_DETAILS', `Driver viewed receipt for trip ${tripId}`, tripDate);
                        sessionStorage.setItem(sessionKey, 'true');
                    }
                });
            }
        }
    }

    window.renderTripPhotos = function() {
        const gallery = document.getElementById('trip-photos-gallery');
        const list = document.getElementById('photos-list');
        if (!gallery || !list) return;

        const photos = window.currentDocTrip ? (window.currentDocTrip[55] || []) : [];

        if (photos.length === 0) {
            gallery.style.display = 'none';
            return;
        }

        gallery.style.display = 'block';
        list.innerHTML = '';

        const canDeletePhoto = typeof window.isAdmin === 'function' && window.isAdmin();
        photos.forEach((url, idx) => {
            const div = document.createElement('div');
            div.style.position = 'relative';
            const delBtn = canDeletePhoto
                ? `<button onclick="deleteTripPhoto(${idx})" style="position: absolute; top: -8px; right: -8px; background: #ef4444; color: white; border: none; border-radius: 50%; width: 24px; height: 24px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 10px; box-shadow: 0 2px 5px rgba(0,0,0,0.2);" title="Delete photo">
                    <i class="fas fa-times"></i>
                </button>`
                : '';
            div.innerHTML = `
                <img src="${url}" style="width: 100%; height: 120px; object-fit: cover; border-radius: 6px; border: 1px solid #cbd5e1; cursor: pointer;" onclick="window.open('${url}', '_blank')">
                ${delBtn}
            `;
            list.appendChild(div);
        });
    }

    // ============================================================
    // PHOTO UPLOAD / DELETE LOGIC
    // ============================================================

    window.handleTripPhotoUpload = async function (input) {
        if (!input.files || input.files.length === 0) return;
        if (!window.currentDocTrip) {
            alert('Please select a trip first.');
            input.value = '';
            return;
        }
        if (typeof window.requireDocsTripStarted === 'function' && !window.requireDocsTripStarted('photos')) {
            input.value = '';
            return;
        }

        // --- ROBERT CORTEZ SPECIAL RESTRICTION ---
        const userEmail = (window.userEmail || '').toLowerCase();
        if (userEmail === 'cortes410@aol.com') {
            const tripDriver = (window.currentDocTrip[17] || '').toUpperCase();
            if (tripDriver !== "ROBERT CORTEZ") {
                alert("Restricted: You can only upload photos to trips assigned to ROBERT CORTEZ.");
                input.value = '';
                return;
            }
        }

        const files = Array.from(input.files);
        
        const currentPhotos = Array.isArray(window.currentDocTrip[55])
            ? [...window.currentDocTrip[55]]
            : [];
            
        if (currentPhotos.length + files.length !== 4) {
            const needed = 4 - currentPhotos.length;
            if (currentPhotos.length === 0) {
                alert("Para archivar esta orden correctamente debe seleccionar 4 fotos exactamente.");
            } else if (needed > 0) {
                alert(`Para archivar esta orden correctamente debe tener exactamente 4 fotos. Actualmente tiene ${currentPhotos.length}, por lo que debe seleccionar exactamente ${needed} foto(s) más.`);
            } else {
                alert(`Ya tiene ${currentPhotos.length} foto(s). No puede exceder el límite de 4 fotos por orden.`);
            }
            input.value = '';
            return;
        }

        input.value = ''; // Reset so same file can be picked again

        // Show loading state on the button
        const btn = document.getElementById('btn-docs-photos');
        const originalHTML = btn ? btn.innerHTML : '';
        if (btn) btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading...';

        try {
            const tripId = window.currentDocTrip[0];
            const currentPhotos = Array.isArray(window.currentDocTrip[55])
                ? [...window.currentDocTrip[55]]
                : [];

            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                const ext = file.name.split('.').pop() || 'jpg';
                const fileName = `trip_${tripId}_${Date.now()}_${i}.${ext}`;
                const filePath = `trip-photos/${fileName}`;

                // Upload to Supabase Storage bucket 'receipts'
                const { data: uploadData, error: uploadError } = await db.storage
                    .from('receipts')
                    .upload(filePath, file, {
                        cacheControl: '3600',
                        upsert: false,
                        contentType: file.type
                    });

                if (uploadError) throw uploadError;

                // Get public URL
                const { data: { publicUrl } } = db.storage
                    .from('receipts')
                    .getPublicUrl(filePath);

                currentPhotos.push(publicUrl);
            }

            // Save to Supabase
            const { error: updateError } = await db.from('trips')
                .update({ photos: currentPhotos })
                .eq('trip_id', tripId);

            if (updateError) throw updateError;

            // Update local cache
            window.currentDocTrip[55] = currentPhotos;
            const idx = window.currentTrips.findIndex(t => t[0] === tripId);
            if (idx !== -1) window.currentTrips[idx][55] = currentPhotos;

            // Refresh UI
            window.renderTripPhotos();
            window.drawReceipt();

            if (window.showToast) window.showToast('Photos uploaded successfully!', 'success');
            if (typeof window.maybeClearStartWhenReceiptComplete === 'function') {
                await window.maybeClearStartWhenReceiptComplete(window.currentDocTrip);
            }

        } catch (err) {
            console.error('Error uploading photo:', err);
            alert('Error uploading photo: ' + (err.message || JSON.stringify(err)));
        } finally {
            if (btn) btn.innerHTML = originalHTML;
        }
    };

    window.deleteTripPhoto = async function (idx) {
        if (typeof window.denyNonAdminDelete === 'function' && window.denyNonAdminDelete()) return;
        if (!window.currentDocTrip) return;
        if (!confirm('Delete this photo? This cannot be undone.')) return;

        const photos = Array.isArray(window.currentDocTrip[55])
            ? [...window.currentDocTrip[55]]
            : [];

        if (idx < 0 || idx >= photos.length) return;

        const urlToDelete = photos[idx];
        const tripId = window.currentDocTrip[0];

        // Show loading
        const btn = document.getElementById('btn-docs-photos');
        const originalHTML = btn ? btn.innerHTML : '';
        if (btn) btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Deleting...';

        try {
            // Extract Storage file path from public URL
            // Public URL format: https://<project>.supabase.co/storage/v1/object/public/receipts/<path>
            const urlObj = new URL(urlToDelete);
            const pathParts = urlObj.pathname.split('/object/public/receipts/');
            if (pathParts.length === 2) {
                const storagePath = decodeURIComponent(pathParts[1]);
                const { error: delStorageErr } = await db.storage
                    .from('receipts')
                    .remove([storagePath]);
                if (delStorageErr) {
                    console.warn('Could not delete from Storage (continuing):', delStorageErr.message);
                }
            }

            // Remove from array
            photos.splice(idx, 1);

            // Update Supabase
            const { error: updateError } = await db.from('trips')
                .update({ photos: photos })
                .eq('trip_id', tripId);

            if (updateError) throw updateError;

            // Update local cache
            window.currentDocTrip[55] = photos;
            const tripIdx = window.currentTrips.findIndex(t => t[0] === tripId);
            if (tripIdx !== -1) window.currentTrips[tripIdx][55] = photos;

            // Refresh UI
            window.renderTripPhotos();
            window.drawReceipt();

            if (window.showToast) window.showToast('Photo deleted.', 'success');

        } catch (err) {
            console.error('Error deleting photo:', err);
            alert('Error deleting photo: ' + (err.message || JSON.stringify(err)));
        } finally {
            if (btn) btn.innerHTML = originalHTML;
        }
    };

    // options: { excludePhotos: boolean, hideDriverNotes: boolean, companyOverride }
    window.getTripReceiptContent = function (trip, options = {}) {
        if (!trip) return '';
        const takeTax = (trip[49] === true || trip[49] === 'true' || trip[49] === 'YES' || trip[49] === 'on' || trip[49] === 1);
        const taxRate = takeTax ? (parseFloat(trip[50]) || 0) : 0;
        const flagOn = (v) => (v === true || v === 'true' || v === 'YES' || v === 'on' || v === 1);
        const showBilling = flagOn(trip[51]);
        const receiptTotalOnly = flagOn(trip[97]);

        const data = {
            date: window.formatDateMMDDYYYY(trip[1]),
            cont: (trip[3] && trip[3] !== '---') ? trip[3] : '',
            size: (trip[2] && trip[2] !== '---') ? trip[2] : '',
            rel: (trip[4] && trip[4] !== '---') ? trip[4] : '',
            order: (trip[5] && trip[5] !== '---') ? trip[5] : '',
            doors: (trip[9] && trip[9] !== '---') ? trip[9] : '',
            _rawPhone: (trip[23] && trip[23] !== '---') ? trip[23].trim() : '',
            pickup: (trip[7] && trip[7] !== '---') ? trip[7] : '',
            place: (trip[8] && trip[8] !== '---') ? trip[8] : '',
            miles: parseFloat(trip[10]) || 0,
            yard: (parseFloat(trip[13]) || 0) * (parseInt(trip[53]) || 1),
            storage: parseFloat(trip[14]) || 0,
            transp: (parseFloat(trip[18]) || 0) * (parseInt(trip[53]) || 1),
            sales: (parseFloat(trip[20]) || 0) * (parseInt(trip[53]) || 1),
            qty: parseInt(trip[53]) || 1,
            taxRate: taxRate,
            takeTax: takeTax,
            showBilling: showBilling,
            driver: (trip[17] && trip[17] !== '---') ? trip[17] : '',
            seller: (() => {
                const val = (typeof window.tripCreatorEmail === 'function')
                    ? window.tripCreatorEmail(trip)
                    : ((trip[60] && trip[60] !== '---') ? trip[60] : trip[61]);
                if (!val || val === '---') return '';
                if (!String(val).includes('@')) return String(val).toUpperCase();
                const cleanEmail = String(val).trim().toLowerCase();
                const name = window.globalUserNameMap ? window.globalUserNameMap[cleanEmail] : null;
                return name || String(val).split('@')[0].toUpperCase();
            })(),
            notes: (() => {
                const raw = (trip[25] && trip[25] !== '---') ? String(trip[25]) : '';
                const cleaned = window.stripMoveTag ? window.stripMoveTag(raw) : raw;
                return cleaned || '';
            })(),
            relType: (() => {
                const val = String(trip[44] || '').trim().toUpperCase();
                return (val === 'DRY' || val === 'REEFER') ? val : '';
            })(),
            relCond: (() => {
                const val = String(trip[45] || '').trim().toUpperCase();
                return (val === 'NEW' || val === 'USED') ? val : '';
            })(),
            usedGrade: window.normalizeUsedGrade
                ? window.normalizeUsedGrade(trip[45], trip[91])
                : '',
            status: trip[41] || 'PENDING_PAYMENT',
            yardStatus: trip[30] === 'PAID' ? 'PAID' : 'PENDING',
            storageStatus: trip[31] === 'PAID' ? 'PAID' : 'PENDING',
            transpStatus: trip[32] === 'PAID' ? 'PAID' : 'PENDING',
            salesStatus: trip[33] === 'PAID' ? 'PAID' : 'PENDING',
            taxStatus: (trip[52] === 'PAID' || trip[52] === true || trip[52] === 'true') ? 'PAID' : 'PENDING',
            signature: trip[54] || '',
            signature_driver: trip[56] || '',
            customer: (trip[11] && trip[11] !== '---') ? trip[11] : '',
            bookingNo: (trip[65] && trip[65] !== '---') ? trip[65] : ''
        };

        // Show the entire phone field content exactly as entered
        const _raw = data._rawPhone;
        data.clientName = ''; 
        data.phone = _raw;

        const subtotal = data.yard + data.storage + data.transp + data.sales;
        const taxVal = subtotal * (data.taxRate / 100);
        const total = subtotal + taxVal;
        const transProg = (typeof window.getTransportSplitProgress === 'function')
            ? window.getTransportSplitProgress(trip)
            : { received: 0, due: data.transp, isSplit: false, fullyPaid: data.transpStatus === 'PAID' };
        const transDue = transProg.fullyPaid ? 0 : (transProg.isSplit ? transProg.due : data.transp);
        const yardDue = data.yardStatus === 'PAID' ? 0 : data.yard;
        const storageDue = data.storageStatus === 'PAID' ? 0 : data.storage;
        const salesDue = data.salesStatus === 'PAID' ? 0 : data.sales;
        const taxDue = (!data.takeTax || data.taxStatus === 'PAID') ? 0 : taxVal;
        const totalDue = yardDue + storageDue + transDue + salesDue + taxDue;

        const f = (label, val) => {
            if (!val || val === '---') return '';
            return `<div class="receipt-field"><label>${label}</label><span>${val}</span></div>`;
        };

        const s = (title, content) => {
            if (!content.trim()) return '';
            return `<div class="receipt-section-title">${title}</div><div class="receipt-grid-3">${content}</div>`;
        };

        const logisticContent = f('RELEASE / BOOKING', data.rel) + f('BOOKING NUMBER', data.bookingNo) + f('ORDER / BOL', data.order) + f('DRIVER', data.driver) + f('DISPATCHER', data.seller);
        const equipmentContent = f('CONTAINER #', data.cont) + f('SIZE', data.size) + f('TYPE', data.relType) + f('CONDITION', data.relCond) + f('WWT / CW', data.usedGrade) + f('QTY', data.qty > 1 ? data.qty : '') + f('DOORS DIRECTION', data.doors) + f('PICK UP FROM', data.pickup) + f('DELIVERY PLACE', data.place) + (data.miles > 0 ? f('MILES', data.miles.toLocaleString() + ' mi') : '');
        
        const isManager = (window.currentUserRole !== 'driver');
        const canSeeClient = (isManager || data.status === 'COMPLETE');
        const clientContent = (canSeeClient ? (f('CUSTOMER', data.customer) + f('CUSTOMER NAME', data.clientName)) : '') + f('PHONE', data.phone);

        const bBadge = (st) => `<span style="font-size:0.65rem; font-weight:bold; padding:2px 6px; border-radius:4px; margin-right:8px; display:inline-block; vertical-align:middle; ${st==='PAID' ? 'background:#dcfce7; color:#166534; border:1px solid #166534;' : (st==='PARTIAL' ? 'background:#ffedd5; color:#9a3412; border:1px solid #c2410c;' : 'background:#fee2e2; color:#991b1b; border:1px solid #991b1b;')}">${st}</span>`;
        let billingRows = '';
        if (data.yard > 0) billingRows += `<tr><td>Yard Fee</td><td style="text-align:right;">${bBadge(data.yardStatus)}$${data.yard.toFixed(2)}</td></tr>`;
        if (data.storage > 0) billingRows += `<tr><td>Storage</td><td style="text-align:right;">${bBadge(data.storageStatus)}$${data.storage.toFixed(2)}</td></tr>`;
        if (data.transp > 0) {
            const tBadge = transProg.fullyPaid ? 'PAID' : (transProg.isSplit && transProg.received > 0.009 ? 'PARTIAL' : data.transpStatus);
            billingRows += `<tr><td>Transport</td><td style="text-align:right;">${bBadge(tBadge)}$${data.transp.toFixed(2)}</td></tr>`;
            if (!transProg.fullyPaid && transProg.isSplit && transProg.received > 0.009) {
                if (transProg.bankPaid && transProg.bank > 0.009) {
                    billingRows += `<tr><td style="padding-left:18px;color:#166534;">Paid (bank)</td><td style="text-align:right;color:#166534;">−$${transProg.bank.toFixed(2)}</td></tr>`;
                }
                if (transProg.cashPaid && transProg.cash > 0.009) {
                    billingRows += `<tr><td style="padding-left:18px;color:#166534;">Paid (cash)</td><td style="text-align:right;color:#166534;">−$${transProg.cash.toFixed(2)}</td></tr>`;
                }
                billingRows += `<tr><td style="padding-left:18px;color:#9a3412;">Balance due</td><td style="text-align:right;color:#9a3412;">$${transProg.due.toFixed(2)}</td></tr>`;
            }
        }
        if (data.sales > 0) billingRows += `<tr><td>Sales</td><td style="text-align:right;">${bBadge(data.salesStatus)}$${data.sales.toFixed(2)}</td></tr>`;
        if (data.takeTax && taxVal > 0) billingRows += `<tr><td>Taxes (${data.taxRate}%)</td><td style="text-align:right;">${bBadge(data.taxStatus)}$${taxVal.toFixed(2)}</td></tr>`;

        const canSeeBilling = data.showBilling;
        let billingSectionHtml = '';
        if (total > 0 && canSeeBilling) {
            const totalRow = `<tfoot><tr class="receipt-total-row"><td>TOTAL DUE</td><td style="text-align:right;">$${totalDue.toFixed(2)}</td></tr></tfoot>`;
            billingSectionHtml = receiptTotalOnly
                ? `<div class="receipt-section-title">Billing Summary</div><table class="receipt-table">${totalRow}</table>`
                : `<div class="receipt-section-title">Billing Summary</div><table class="receipt-table"><tbody>${billingRows}</tbody>${totalRow}</table>`;
        }

        const isJR = (options.companyOverride === 'JR SUPER CRANE' || options.companyOverride === 'JR_SUPER_CRANE');
        const collectInfo = (!options.excludePhotos && window.getCollectAtStop) ? window.getCollectAtStop(trip) : null;
        const collectNotice = collectInfo
            ? `<div class="collect-at-stop-notice" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 12px 0;padding:6px 10px;background:#fffbeb;border:1px solid #f59e0b;border-radius:6px;">
                    <span style="font-size:0.68rem;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:#92400e;">Collect at Stop</span>
                    <span style="font-size:0.95rem;font-weight:900;color:#78350f;">$${collectInfo.amount.toFixed(2)}</span>
               </div>`
            : '';
        return `
            <div class="receipt-content-wrapper" style="font-family: 'Outfit', sans-serif;">
                ${collectNotice}
                <div class="receipt-header">
                    <div>
                        <h1 style="color:${isJR ? '#1e40af' : '#b91c1c'}; margin:0;">${isJR ? 'JR SUPER CRANE' : 'RP TULIPAN'}</h1>
                        <p style="font-weight:900; margin:0;">${isJR ? '' : 'TRANSPORT, INC.'}</p>
                    </div>
                    <div style="text-align:right;">
                        <h2 style="margin:0;">RECEIPT</h2>
                        <p>ORDER: ${data.order}</p>
                        <p>DATE: ${data.date}</p>
                    </div>
                </div>
                ${s('Logistics', logisticContent)}
                ${s('Equipment', equipmentContent)}
                ${s('Client', clientContent)}
                ${billingSectionHtml}
                ${(data.notes && !options.hideDriverNotes && !options.excludePhotos) ? `<div class="receipt-driver-note" style="margin-top:25px; border-left: 4px solid #b91c1c; padding-left:10px; background:#f8fafc;">${data.notes}</div>` : ''}
                <div class="receipt-signatures-wrapper" style="display:flex;flex-direction:row;justify-content:space-between;align-items:flex-end;gap:48px;margin-top:70px;width:100%;">
                    <div class="signature-box" style="flex:1;width:45%;max-width:45%;text-align:center;position:relative;">
                        ${data.signature_driver ? `<img src="${data.signature_driver}" alt="" style="display:block;margin:0 auto 6px;max-height:60px;max-width:100%;object-fit:contain;">` : '<div style="height:60px;"></div>'}
                        <div style="border-top:1px solid #000;padding-top:8px;font-weight:700;">${isJR ? 'JR SUPER CRANE' : 'RP TULIPAN'}</div>
                    </div>
                    <div class="signature-box" style="flex:1;width:45%;max-width:45%;text-align:center;position:relative;">
                        ${data.signature ? `<img src="${data.signature}" alt="" style="display:block;margin:0 auto 6px;max-height:60px;max-width:100%;object-fit:contain;">` : '<div style="height:60px;"></div>'}
                        <div style="border-top:1px solid #000;padding-top:8px;font-weight:700;">CUSTOMER</div>
                    </div>
                </div>
            </div>
        `;
    }

    // ── PHOTOS-ONLY RECEIPT CONTENT (for 3rd PDF in email) ───
    window.getTripPhotosOnlyContent = function (trip, options = {}) {
        const photos  = trip[55] || [];
        const orderNo = (trip[5] && trip[5] !== '---') ? trip[5] : '';
        const dateStr = window.formatDateMMDDYYYY ? window.formatDateMMDDYYYY(trip[1]) : (trip[1] || '');
        const isJR = (options.companyOverride === 'JR SUPER CRANE' || options.companyOverride === 'JR_SUPER_CRANE');
        const companyName = isJR ? 'JR SUPER CRANE INC' : 'RP TULIPAN TRANSPORT, INC.';

        if (photos.length === 0) {
            return `
                <div class="receipt-content-wrapper" style="font-family:'Outfit',sans-serif;text-align:center;color:#64748b;">
                    <h2>${companyName}</h2>
                    <p>Order: ${orderNo} | Date: ${dateStr}</p>
                    <p style="margin-top:60px;font-size:1.2rem;">No photos uploaded for this order.</p>
                </div>
            `;
        }

        let imgList = '';
        photos.forEach(url => {
            imgList += `
                <div style="break-inside:avoid;margin-bottom:10px;">
                    <img src="${url}" style="width:100%;max-height:180px;object-fit:cover;border-radius:6px;border:1px solid #e2e8f0;" loading="eager">
                </div>
            `;
        });

        return `
            <div class="receipt-content-wrapper" style="font-family:'Outfit',sans-serif;">
                <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #1e293b;padding-bottom:10px;margin-bottom:15px;">
                    <div>
                        <h1 style="color:${isJR ? '#1e40af' : '#b91c1c'};margin:0;font-size:1.4rem;font-weight:900;">${isJR ? 'JR SUPER CRANE' : 'RP TULIPAN'}</h1>
                        <p style="font-weight:900;margin:0;font-size:0.85rem;">${isJR ? '' : 'TRANSPORT, INC.'}</p>
                    </div>
                    <div style="text-align:right;">
                        <h2 style="margin:0;color:#1e293b;font-size:1.1rem;">DELIVERY EVIDENCE</h2>
                        <p style="margin:2px 0;font-size:0.85rem;">Order: <strong>${orderNo}</strong></p>
                        <p style="margin:2px 0;font-size:0.85rem;">Date: <strong>${dateStr}</strong></p>
                        <p style="margin:2px 0;color:#64748b;font-size:0.75rem;">${photos.length} photo(s) attached</p>
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;">
                    ${imgList}
                </div>
            </div>
        `;
    };

    window.drawReceipt = function () {
        const preview = document.getElementById('receipt-a4');
        if (!preview || !window.currentDocTrip) return;
        preview.innerHTML = window.getTripReceiptContent(window.currentDocTrip);
        const grade = window.normalizeUsedGrade
            ? window.normalizeUsedGrade(window.currentDocTrip[45], window.currentDocTrip[91])
            : '';
        preview.classList.toggle('receipt-cw-preview', grade === 'CW');
    }

    window.clearDocsFilters = function () {
        const fromDate = document.getElementById('trip-from-date');
        const toDate = document.getElementById('trip-to-date');
        const driverDd = document.getElementById('docs-driver-dropdown');
        const customerDd = document.getElementById('docs-customer-dropdown');
        const statusDd = document.getElementById('docs-status-dropdown');
        const paymentDd = document.getElementById('docs-payment-dropdown');

        if (fromDate) fromDate.value = '';
        if (toDate) toDate.value = '';
        if (driverDd) driverDd.value = '';
        if (customerDd) customerDd.value = '';
        if (statusDd) statusDd.value = '';
        if (paymentDd) paymentDd.value = '';
        const orderSearch = document.getElementById('docs-order-search');
        if (orderSearch) orderSearch.value = '';

        window.loadDocTrips(true);
    }

    window.refreshDocsModule = async function () {
        await window.withRefreshButton('btn-refresh-docs', async () => {
            await window.loadDocTrips(true);
        }, 'docs');
    };

    // ============================================================
    // PRINT LOGIC
    // ============================================================
    window.printA4Document = function () {
        const el = document.getElementById('receipt-a4');
        if (!el || !window.currentDocTrip) {
            alert('Please select a trip first.');
            return;
        }

        const printWin = window.open('', '_blank', 'width=1000,height=1200');
        if (!printWin) {
            alert('Popup blocked. Please allow popups for this site and try again.');
            return;
        }

        printWin.document.write('<html><head><title>Print Receipt</title>');
        printWin.document.write('<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;700;900&display=swap" rel="stylesheet">');
        printWin.document.write('<style>');
        printWin.document.write(`
            * { box-sizing: border-box; }
            body { margin: 0; padding: 0; font-family: 'Outfit', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .a4-paper { width: 210mm; margin: 0 auto; padding: 15mm 20mm; background: white; min-height: 297mm; }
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
            .receipt-signatures-wrapper { display: flex !important; flex-direction: row !important; justify-content: space-between; align-items: flex-end; gap: 48px; margin-top: 70px; width: 100%; }
            .signature-box { width: 45% !important; max-width: 45% !important; flex: 1; text-align: center; margin-top: 0; }
            .collect-at-stop-notice { display: none !important; }
            .receipt-driver-note { display: none !important; }
            @media print {
                @page { size: A4; margin: 10mm; }
                body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                .collect-at-stop-notice { display: none !important; }
                .receipt-driver-note { display: none !important; }
            }
        `);
        printWin.document.write('</style></head><body>');
        printWin.document.write('<div class="a4-paper">');
        printWin.document.write(el.innerHTML);
        printWin.document.write('</div></body></html>');
        printWin.document.close();

        // Wait for fonts/images to load before printing
        printWin.onload = function () {
            setTimeout(() => {
                printWin.focus();
                printWin.print();
            }, 600);
        };

        // Fallback if onload doesn't fire (some browsers)
        setTimeout(() => {
            if (!printWin.closed) {
                printWin.focus();
                printWin.print();
            }
        }, 1500);
    };

    // ============================================================
    // SIGNATURE MODAL LOGIC
    // ============================================================
    let _sigType = 'customer'; // 'customer' | 'driver'
    let _sigCanvas = null;
    let _sigCtx = null;
    let _sigDrawing = false;
    let _sigLastX = 0;
    let _sigLastY = 0;

    function _sigGetPos(e, canvas) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        if (e.touches) {
            return {
                x: (e.touches[0].clientX - rect.left) * scaleX,
                y: (e.touches[0].clientY - rect.top) * scaleY
            };
        }
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY
        };
    }

    function _sigStart(e) {
        e.preventDefault();
        _sigDrawing = true;
        const pos = _sigGetPos(e, _sigCanvas);
        _sigLastX = pos.x;
        _sigLastY = pos.y;
        _sigCtx.beginPath();
        _sigCtx.arc(pos.x, pos.y, 1.5, 0, Math.PI * 2);
        _sigCtx.fillStyle = '#1e293b';
        _sigCtx.fill();
    }

    function _sigMove(e) {
        if (!_sigDrawing) return;
        e.preventDefault();
        const pos = _sigGetPos(e, _sigCanvas);
        _sigCtx.beginPath();
        _sigCtx.moveTo(_sigLastX, _sigLastY);
        _sigCtx.lineTo(pos.x, pos.y);
        _sigCtx.strokeStyle = '#1e293b';
        _sigCtx.lineWidth = 2.5;
        _sigCtx.lineCap = 'round';
        _sigCtx.lineJoin = 'round';
        _sigCtx.stroke();
        _sigLastX = pos.x;
        _sigLastY = pos.y;
    }

    function _sigEnd() { _sigDrawing = false; }

    window.openSignatureModal = function (type) {
        if (!window.currentDocTrip) {
            alert('Please select a trip first.');
            return;
        }
        if (typeof window.requireDocsTripStarted === 'function' && !window.requireDocsTripStarted('signatures')) {
            return;
        }

        // --- ROBERT CORTEZ SPECIAL RESTRICTION ---
        const userEmail = (window.userEmail || '').toLowerCase();
        if (userEmail === 'cortes410@aol.com') {
            const tripDriver = (window.currentDocTrip[17] || '').toUpperCase();
            if (tripDriver !== "ROBERT CORTEZ") {
                alert("Restricted: You can only sign for trips assigned to ROBERT CORTEZ.");
                return;
            }
        }
        _sigType = type || 'customer';
        const modal = document.getElementById('signature-modal');
        const title = document.getElementById('signature-modal-title');
        if (!modal) return;

        if (title) {
            title.innerHTML = _sigType === 'driver'
                ? '<i class="fas fa-user-tie"></i> Driver Signature'
                : '<i class="fas fa-file-signature"></i> Client Signature';
        }

        // Setup canvas
        _sigCanvas = document.getElementById('signature-pad');
        if (!_sigCanvas) return;
        _sigCtx = _sigCanvas.getContext('2d');
        _sigCtx.clearRect(0, 0, _sigCanvas.width, _sigCanvas.height);

        // Pre-load existing signature if any
        const existingSig = _sigType === 'driver'
            ? (window.currentDocTrip[56] || '')
            : (window.currentDocTrip[54] || '');
        if (existingSig) {
            const img = new Image();
            img.onload = () => _sigCtx.drawImage(img, 0, 0, _sigCanvas.width, _sigCanvas.height);
            img.src = existingSig;
        }

        // Remove old listeners, re-add fresh
        const c = _sigCanvas;
        const newCanvas = c.cloneNode(true);
        c.parentNode.replaceChild(newCanvas, c);
        _sigCanvas = newCanvas;
        _sigCtx = _sigCanvas.getContext('2d');
        if (existingSig) {
            const img2 = new Image();
            img2.onload = () => _sigCtx.drawImage(img2, 0, 0, _sigCanvas.width, _sigCanvas.height);
            img2.src = existingSig;
        }

        _sigCanvas.addEventListener('mousedown', _sigStart);
        _sigCanvas.addEventListener('mousemove', _sigMove);
        _sigCanvas.addEventListener('mouseup', _sigEnd);
        _sigCanvas.addEventListener('mouseleave', _sigEnd);
        _sigCanvas.addEventListener('touchstart', _sigStart, { passive: false });
        _sigCanvas.addEventListener('touchmove', _sigMove, { passive: false });
        _sigCanvas.addEventListener('touchend', _sigEnd);

        modal.style.display = 'flex';
    };

    window.closeSignatureModal = function () {
        const modal = document.getElementById('signature-modal');
        if (modal) modal.style.display = 'none';
    };

    window.clearSignature = function () {
        if (_sigCtx && _sigCanvas) {
            _sigCtx.clearRect(0, 0, _sigCanvas.width, _sigCanvas.height);
        }
    };

    window.saveSignature = async function () {
        if (!_sigCanvas) return;

        // Check if canvas is blank
        const px = _sigCtx.getImageData(0, 0, _sigCanvas.width, _sigCanvas.height).data;
        const isBlank = px.every(v => v === 0);
        if (isBlank) {
            alert('Please draw a signature before saving.');
            return;
        }

        if (window._pdfSignPlacement && typeof window.finishOrderPdfSignature === 'function') {
            await window.finishOrderPdfSignature(_sigCanvas);
            return;
        }

        if (!window.currentDocTrip) return;

        const dataUrl = _sigCanvas.toDataURL('image/png');
        const tripId = window.currentDocTrip[0];

        // Determine which column to update: trip[54] = customer sig, trip[56] = driver sig
        const colName = _sigType === 'driver' ? 'signature_driver' : 'signature';

        try {
            const { error } = await db.from('trips').update({ [colName]: dataUrl }).eq('trip_id', tripId);
            if (error) throw error;

            // Update local cache
            if (_sigType === 'driver') {
                window.currentDocTrip[56] = dataUrl;
            } else {
                window.currentDocTrip[54] = dataUrl;
            }

            // Also update in currentTrips array
            const idx = window.currentTrips.findIndex(t => t[0] === tripId);
            if (idx !== -1) {
                if (_sigType === 'driver') window.currentTrips[idx][56] = dataUrl;
                else window.currentTrips[idx][54] = dataUrl;
            }

            window.closeSignatureModal();
            window.drawReceipt();

            // Toast notification
            if (window.showToast) {
                window.showToast(_sigType === 'driver' ? 'Driver signature saved!' : 'Client signature saved!', 'success');
            } else {
                alert(_sigType === 'driver' ? 'Driver signature saved!' : 'Client signature saved!');
            }
            if (typeof window.maybeClearStartWhenReceiptComplete === 'function') {
                await window.maybeClearStartWhenReceiptComplete(window.currentDocTrip);
            }
        } catch (err) {
            console.error('Error saving signature:', err);
            alert('Error saving signature: ' + (err.message || err));
        }
    };

})();
