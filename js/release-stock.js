/**
 * Release stock rules — the single place that decides when a container leaves a Release.
 *
 *  - A container leaves its Release only when a FINISHED order (COMPLETE / PAID) that takes it
 *    from that Release has Sales, Storage or Rent.
 *  - Transport and Yard Services never move stock. Orders whose container comes out of the
 *    Yard / Storage never do either (the container was already counted when it went in).
 *  - Stock is counted per DISTINCT real container number (ISO): the same container in
 *    several orders is counted once. An order may list several numbers in N. Cont.
 *  - Lot: if N. Cont has no ISO numbers but says LOT / LOTE, stock is deducted by QTY.
 *  - Empty N. Cont does not move stock.
 *  - Saving / deleting an order applies only the CHANGE in that count to releases.total_stock
 *    (see snapshot / apply), so manual stock corrections and old data are never overwritten.
 */
(function () {
    'use strict';

    const FINISHED = ['COMPLETE', 'PAID'];
    const TRIP_COLUMNS = 'trip_id, order_no, date, n_cont, release_no, size, qty, status, has_sales, move_to_yard, service_mode, container_source, note, deduct_stock, booking_no';

    const key = (v) => String(v == null ? '' : v).trim().toUpperCase();

    // ---------- Container numbers ----------

    // ISO 6346 letter values: A=10, B=12, C=13 ... (multiples of 11 are skipped)
    const LETTER_VALUE = (() => {
        const map = {};
        let v = 10;
        for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
            if (v % 11 === 0) v++;
            map[c] = v++;
        }
        return map;
    })();

    function checkDigitOk(no) {
        let sum = 0;
        for (let i = 0; i < 10; i++) {
            const value = i < 4 ? LETTER_VALUE[no[i]] : Number(no[i]);
            sum += value * Math.pow(2, i);
        }
        return (sum % 11) % 10 === Number(no[10]);
    }

    // "ABCD1234567, EFGH7654321" -> ['ABCD1234567', 'EFGH7654321'] (unique, upper case)
    function parseContainerNumbers(raw) {
        const out = [];
        String(raw == null ? '' : raw).split(/[,;/\s]+/).forEach((token) => {
            const no = token.replace(/-/g, '').toUpperCase();
            if (no && !out.includes(no)) out.push(no);
        });
        return out;
    }

    // '' when fine, 'format' (not 4 letters + 7 digits) or 'check' (check digit does not match)
    function containerProblem(no) {
        if (!/^[A-Z]{4}\d{7}$/.test(no)) return 'format';
        return checkDigitOk(no) ? '' : 'check';
    }

    function isIsoContainerNo(no) {
        return /^[A-Z]{4}\d{7}$/.test(no);
    }

    function validContainerNumbers(numbers) {
        return (numbers || []).filter(isIsoContainerNo);
    }

    function hasLotMarker(raw) {
        return /\bLOTES?\b|\bLOTS?\b/i.test(String(raw || ''));
    }

    function isLotPick(f) {
        if (validContainerNumbers(f && f.numbers).length) return false;
        return hasLotMarker(f && f.ncont);
    }

    // Units this order takes out of the release: real ISO numbers, or QTY slots for a marked lot.
    // Empty N. Cont → nothing.
    function pickUnits(f) {
        const valid = validContainerNumbers(f.numbers);
        if (valid.length) return valid;
        if (!isLotPick(f)) return [];
        const q = Math.max(0, parseInt(f.qty, 10) || 0);
        const id = f.id || 'form';
        const units = [];
        for (let i = 0; i < q; i++) units.push(`__LOT__:${id}:${i}`);
        return units;
    }

    // ---------- Order facts (one shape for calendar rows, DB rows and the open form) ----------

    function makeFacts(o) {
        const release = key(o.release);
        const meta = window.parseMoveMeta ? window.parseMoveMeta(o.note) : { parentId: null };
        const numbers = parseContainerNumbers(o.containers);
        return {
            id: o.id == null ? '' : String(o.id),
            orderNo: o.orderNo || '',
            date: o.date || '',
            release: release === '---' ? '' : release,
            size: key(o.size),
            status: key(o.status),
            source: key(o.source) || 'RELEASE',
            sales: !!o.sales,
            storage: !!o.storage,
            rent: !!o.rent,
            followOn: !!meta.parentId,
            ncont: String(o.containers == null ? '' : o.containers).trim(),
            numbers,
            qty: parseInt(o.qty, 10) || 1
        };
    }

    const truthy = (v) => v === true || v === 'true';

    function factsFromRow(row) {
        return makeFacts({
            id: row[0], date: row[1], size: row[2], containers: row[3], release: row[4], orderNo: row[5],
            note: row[25], status: row[41], source: row[58], qty: row[53],
            sales: row[43] === 'YES', storage: truthy(row[62]), rent: key(row[26]) === 'RENT'
        });
    }

    function factsFromDb(t) {
        return makeFacts({
            id: t.trip_id, date: t.date, size: t.size, containers: t.n_cont, release: t.release_no,
            orderNo: t.order_no, note: t.note, status: t.status, source: t.container_source, qty: t.qty,
            sales: t.has_sales === 'YES', storage: truthy(t.move_to_yard), rent: key(t.service_mode) === 'RENT'
        });
    }

    function formValue(idSel, idMan) {
        const man = document.getElementById(idMan);
        const sel = document.getElementById(idSel);
        return (man && man.style.display !== 'none') ? man.value : (sel ? sel.value : '');
    }

    // What the open form would save right now. `o` overrides any value already known by the caller.
    function factsFromForm(o) {
        const checked = (id) => !!document.getElementById(id)?.checked;
        const prevId = window.editingTripDbId;
        const prev = prevId && (window.currentTrips || []).find((t) => t[0] === prevId);
        return makeFacts(Object.assign({
            id: prevId,
            release: formValue('in-release-sel', 'in-release'),
            size: formValue('in-size-sel', 'in-size'),
            containers: document.getElementById('in-ncont')?.value,
            qty: document.getElementById('in-qty')?.value,
            status: document.getElementById('in-status-toggle')?.value,
            source: document.getElementById('in-container-source')?.value,
            note: prev ? prev[25] : '',
            sales: checked('in-flag3'),
            storage: checked('in-move-to-yard'),
            rent: checked('in-move-to-rentals')
        }, o || {}));
    }

    // Takes a container out of the release (ignores whether the order is finished yet).
    const consumesRelease = (f) => !!f.release && f.source === 'RELEASE' && !f.followOn && (f.sales || f.storage || f.rent);
    const isFinished = (f) => FINISHED.includes(f.status);
    const countsAsPicked = (f) => isFinished(f) && consumesRelease(f);

    // ---------- Release rows and counting ----------

    function releaseRows(list) {
        return (list || [])
            .map((r) => ({
                id: r[15],
                no: key(r[0]),
                size: key(r[16]),
                stock: parseInt(r[14], 10) || 0,
                initial: (parseInt(r[7], 10) || 0) + (parseInt(r[9], 10) || 0) + (parseInt(r[11], 10) || 0),
                raw: r
            }))
            .filter((r) => r.no && r.no !== '---');
    }

    // Same release number + same size, otherwise the first row of that release.
    function pickRow(rows, relNo, size) {
        const no = key(relNo);
        const sz = key(size);
        const same = rows.filter((r) => r.no === no);
        return same.find((r) => r.size === sz) || same[0] || null;
    }

    // rowId -> Map(containerNo -> Set(orderIds that hold it))
    function countContainers(rows, facts) {
        const byRow = new Map();
        facts.forEach((f) => {
            if (!countsAsPicked(f)) return;
            const row = pickRow(rows, f.release, f.size);
            if (!row) return;
            if (!byRow.has(row.id)) byRow.set(row.id, new Map());
            const held = byRow.get(row.id);
            pickUnits(f).forEach((no) => {
                if (!held.has(no)) held.set(no, new Set());
                held.get(no).add(f.id);
            });
        });
        return byRow;
    }

    async function fetchReleaseTrips(relNo) {
        const pattern = String(relNo).trim().replace(/[\\%_]/g, '\\$&');
        const { data, error } = await window.db.from('trips')
            .select(TRIP_COLUMNS)
            .ilike('release_no', pattern)
            .or('is_deleted.eq.false,is_deleted.is.null');
        if (error) throw error;
        return data || [];
    }

    // Count of containers per release row as the database holds them right now.
    async function snapshot(relNos) {
        const list = [...new Set((relNos || []).map(key).filter((n) => n && n !== '---'))];
        if (list.length && !(window.currentReleases || []).length && window.loadReleasesData) await window.loadReleasesData();
        const rows = releaseRows(window.currentReleases);
        const facts = [];
        for (const no of list) {
            (await fetchReleaseTrips(no)).forEach((t) => facts.push(factsFromDb(t)));
        }
        return { relNos: list, rows, counts: countContainers(rows, facts) };
    }

    // Applies to releases.total_stock only what changed since `before`. Returns messages for the user.
    async function apply(before) {
        const notices = [];
        let after;
        try {
            after = await snapshot(before.relNos);
        } catch (err) {
            console.error('[Stock] Could not re-count release containers', err);
            return ['The order was saved, but the release stock could NOT be updated. Please check Releases.'];
        }
        const ids = new Set([...before.counts.keys(), ...after.counts.keys()]);
        for (const id of ids) {
            const delta = (before.counts.get(id)?.size || 0) - (after.counts.get(id)?.size || 0);
            if (!delta) continue;
            const row = after.rows.find((r) => r.id === id);
            try {
                await window.applyReleaseStockDelta(id, delta, row && row.raw);
            } catch (err) {
                console.error('[Stock] Release stock update failed', { id, delta, err });
                notices.push(`The order was saved, but the release stock could NOT be updated (${delta > 0 ? '+' : ''}${delta}). Please check Releases.`);
                if (window.logActivity) window.logActivity('STOCK_UPDATE_FAILED', `Release ${id} change ${delta}: ${err && err.message ? err.message : err}`);
            }
        }
        return notices;
    }

    // Message when finishing this order would take more containers than the release has left.
    function shortfall(before, f) {
        if (!countsAsPicked(f)) return '';
        const row = pickRow(before.rows, f.release, f.size);
        if (!row) return '';
        const held = before.counts.get(row.id) || new Map();
        const heldByOthers = (no) => { const ids = held.get(no); return !!ids && [...ids].some((id) => id !== f.id); };
        let projected = 0;
        held.forEach((ids, no) => { if (heldByOthers(no)) projected++; });
        pickUnits(f).forEach((no) => { if (!heldByOthers(no)) projected++; });
        return projected - held.size > row.stock ? 'Stock insuficiente en el Release seleccionado.' : '';
    }

    // What stops (block) or needs confirmation (confirm) before this order can be finished.
    function orderIssue(f, previous) {
        if (!countsAsPicked(f)) return null;
        const sig = (x) => (countsAsPicked(x) ? `${x.release}|${x.size}|${x.qty}|${[...validContainerNumbers(x.numbers)].sort().join(',')}` : '');
        if (previous && sig(previous) === sig(f)) return null; // nothing stock-related changed
        const valid = validContainerNumbers(f.numbers);
        if (!valid.length) {
            if (!isLotPick(f)) return null;
            if ((parseInt(f.qty, 10) || 0) < 1) {
                return { block: 'En un lote, QTY debe ser la cantidad que sale del release.' };
            }
            return null;
        }
        if (f.qty !== valid.length) {
            return { block: `QTY es ${f.qty} pero N. Cont tiene ${valid.length} contenedor(es). Deben coincidir.` };
        }
        const bad = valid.filter((no) => containerProblem(no) === 'check');
        if (bad.length) {
            return { confirm: `Revisa el N. Cont: ${bad.join(', ')} no parece un número de contenedor válido. Un error de tipeo descuenta el release dos veces. ¿Guardar así?` };
        }
        return null;
    }

    // ---------- Expected stock (read-only check shown in the Releases table) ----------

    // Hold-trip rows are arrays shaped like calendar rows (see holdRowFromTrip in delivery-calendar.js).
    window.getReleaseExpectedStock = function (relNo, initialQty) {
        const rel = key(relNo);
        if (!rel || rel === '---') return null;
        const holds = window.releaseHoldTrips;
        if (!Array.isArray(holds) || holds.length === 0 || holds.length >= 3000) return null;
        if ((window.currentReleases || []).filter((r) => key(r[0]) === rel).length !== 1) return null;

        const picked = new Set();
        holds.forEach((row) => {
            const f = row && factsFromRow(row);
            if (f && f.release === rel && countsAsPicked(f)) pickUnits(f).forEach((no) => picked.add(no));
        });
        return Math.max(0, (parseInt(initialQty, 10) || 0) - picked.size);
    };

    // ---------- Order form: read-only notice instead of a button ----------

    // Writes into `box` what the form (with `overrides` applied) would do to the release stock.
    function paintNote(box, overrides) {
        if (!box) return;
        const f = factsFromForm(overrides);
        if (f.source !== 'RELEASE' || !f.release || f.followOn) {
            box.style.display = 'none';
            return;
        }
        let text;
        let color;
        if (consumesRelease(f)) {
            const valid = validContainerNumbers(f.numbers);
            if (valid.length) {
                text = `${isFinished(f) ? 'Esta orden SACA' : 'Al completar la orden SACA'} ${valid.length} contenedor(es): ${valid.join(', ')} del release ${f.release}.`;
                color = { fg: '#991b1b', bg: '#fef2f2', border: '#fecaca' };
            } else if (isLotPick(f)) {
                text = `${isFinished(f) ? 'Esta orden SACA' : 'Al completar la orden SACA'} ${Math.max(1, f.qty || 1)} contenedor(es) por QTY (lote) del release ${f.release}.`;
                color = { fg: '#991b1b', bg: '#fef2f2', border: '#fecaca' };
            } else {
                text = 'NO descuenta del release: escribe el N. Cont o LOT / LOTE (el QTY solo cuenta en un lote).';
                color = { fg: '#475569', bg: '#f1f5f9', border: '#e2e8f0' };
            }
        } else {
            text = 'NO descuenta del release (solo Transport / Yard Services). Venta, Storage o Renta sí descuentan.';
            color = { fg: '#475569', bg: '#f1f5f9', border: '#e2e8f0' };
        }
        box.textContent = text;
        box.style.cssText = `display:block;margin:6px 0 12px;padding:8px 10px;border-radius:10px;font-size:0.74rem;font-weight:800;line-height:1.35;color:${color.fg};background:${color.bg};border:1px solid ${color.border};`;
    }

    const refreshNote = () => paintNote(document.getElementById('stock-effect-note'));

    // Typing several numbers in N. Cont sets QTY to match.
    function syncQtyWithNumbers() {
        const qtyEl = document.getElementById('in-qty');
        const n = validContainerNumbers(parseContainerNumbers(document.getElementById('in-ncont')?.value)).length;
        if (!qtyEl || n < 2 || parseInt(qtyEl.value, 10) === n) return;
        qtyEl.value = n;
        qtyEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const NOTE_TRIGGERS = new Set([
        'in-ncont', 'in-release-sel', 'in-release', 'in-flag1', 'in-flag2', 'in-flag3',
        'in-move-to-yard', 'in-move-to-rentals', 'in-status-toggle', 'in-qty'
    ]);
    const onFormEvent = (e) => {
        if (!e.target || !NOTE_TRIGGERS.has(e.target.id)) return;
        if (e.target.id === 'in-ncont') syncQtyWithNumbers();
        refreshNote();
    };
    document.addEventListener('input', onFormEvent);
    document.addEventListener('change', onFormEvent);

    window.ReleaseStock = {
        parseContainerNumbers, containerProblem, validContainerNumbers, isLotPick, pickUnits,
        factsFromRow, factsFromDb, factsFromForm,
        consumesRelease, isFinished, countsAsPicked,
        releaseRows, pickRow, countContainers, TRIP_COLUMNS,
        snapshot, apply, shortfall, orderIssue, paintNote, refreshNote
    };
})();
