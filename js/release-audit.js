/**
 * Release stock audit (admin only).
 *
 * Compares every release's saved stock with what its finished orders say
 * (initial quantity - distinct ISO numbers, or QTY for lot orders; see release-stock.js) and lets the admin
 * correct a release after reviewing it. Opening the audit changes nothing.
 */
(function () {
    'use strict';

    const PAGE = 1000;
    let report = [];

    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const isAdmin = () => (window.currentUserRole || '').toLowerCase().trim() === 'admin';

    async function fetchAll(makeQuery) {
        const all = [];
        for (let from = 0; ; from += PAGE) {
            const { data, error } = await makeQuery().range(from, from + PAGE - 1);
            if (error) throw error;
            all.push(...(data || []));
            if (!data || data.length < PAGE) break;
        }
        return all;
    }

    const services = (f) => [f.sales && 'Sales', f.storage && 'Storage', f.rent && 'Rent'].filter(Boolean).join(' + ');
    const orderLabel = (f) => `${esc(f.orderNo || '---')} <span style="color:#94a3b8;">${esc(String(f.date || '').split('T')[0])}</span>`;

    // Finished orders that the previous rules deducted but that no longer take containers out of the release.
    const deductedBefore = (t) => t.deduct_stock === true
        || (t.deduct_stock == null && (!t.booking_no || t.booking_no === '---'));

    function buildReport(releases, trips) {
        const RS = window.ReleaseStock;
        const rows = RS.releaseRows(releases.map(window.mapReleaseToArray));
        const byId = new Map(rows.map((row) => [row.id, { row, counted: new Map(), issues: [], dropped: [] }]));

        trips.forEach((t) => {
            const f = RS.factsFromDb(t);
            if (!f.release || f.source !== 'RELEASE' || f.followOn) return;
            const row = RS.pickRow(rows, f.release, f.size);
            if (!row) return;
            const entry = byId.get(row.id);
            if (RS.countsAsPicked(f)) {
                RS.pickUnits(f).forEach((no) => {
                    if (!entry.counted.has(no)) entry.counted.set(no, []);
                    entry.counted.get(no).push(f);
                });
                if (RS.isLotPick(f)) {
                    if ((parseInt(f.qty, 10) || 0) < 1) {
                        entry.issues.push({ f, blocking: true, why: 'Lote sin QTY' });
                    }
                } else {
                    const valid = RS.validContainerNumbers(f.numbers);
                    if (!valid.length) {
                        /* empty / not a lot: does not move stock */
                    } else {
                        if (f.qty !== valid.length) entry.issues.push({ f, why: `QTY ${f.qty} y ${valid.length} contenedor(es)` });
                        const doubtful = valid.filter((no) => RS.containerProblem(no) === 'check');
                        if (doubtful.length) entry.issues.push({ f, why: `Número dudoso: ${doubtful.join(', ')}` });
                    }
                }
            } else if (RS.isFinished(f) && deductedBefore(t)) {
                entry.dropped.push(f);
            }
        });

        return [...byId.values()].map((e) => {
            const shouldBe = Math.max(0, e.row.initial - e.counted.size);
            return Object.assign(e, {
                shouldBe,
                diff: shouldBe - e.row.stock,
                fixable: !e.issues.some((i) => i.blocking)
            });
        });
    }

    function detailHtml(e) {
        const lotOrders = new Map();
        const containerRows = [];
        e.counted.forEach((list, no) => {
            if (String(no).startsWith('__LOT__')) {
                const f = list[0];
                if (f && !lotOrders.has(f.id)) lotOrders.set(f.id, f);
                return;
            }
            containerRows.push(`<tr><td style="font-weight:800;">${esc(no)}</td><td>${list.map(orderLabel).join('<br>')}</td><td>${esc(services(list[0]))}</td></tr>`);
        });
        lotOrders.forEach((f) => {
            containerRows.push(`<tr><td style="font-weight:800;">LOTE × ${esc(f.qty)}</td><td>${orderLabel(f)}</td><td>${esc(services(f))}</td></tr>`);
        });
        const containers = containerRows.join('');
        const dropped = e.dropped.map((f) =>
            `<li>${orderLabel(f)} — ${esc(f.numbers.join(', ') || 'sin N. Cont')} (${f.qty}) <span style="color:#64748b;">no cuenta: no tiene Venta, Storage ni Renta</span></li>`).join('');
        const issues = e.issues.map((i) => `<li>${orderLabel(i.f)} — ${esc(i.why)}</li>`).join('');
        return `
            <div style="display:flex;gap:24px;flex-wrap:wrap;padding:10px 6px;font-size:0.74rem;">
                <div style="flex:1;min-width:280px;">
                    <b>Contenedores contados (${e.counted.size})</b>
                    <table style="width:100%;margin-top:4px;border-collapse:collapse;"><tbody>${containers || '<tr><td style="color:#94a3b8;">Ninguno</td></tr>'}</tbody></table>
                </div>
                <div style="flex:1;min-width:280px;">
                    ${dropped ? `<b>Descontaron antes y hoy no cuentan (${e.dropped.length})</b><ul style="margin:4px 0 10px;padding-left:18px;">${dropped}</ul>` : ''}
                    ${issues ? `<b style="color:#b45309;">Para revisar (${e.issues.length})</b><ul style="margin:4px 0;padding-left:18px;">${issues}</ul>` : ''}
                </div>
            </div>`;
    }

    function rowHtml(e, index) {
        const r = e.row.raw;
        const diffColor = e.diff === 0 ? '#16a34a' : '#dc2626';
        let action = '';
        if (e.diff !== 0) {
            action = e.fixable
                ? `<button type="button" data-fix="${index}" style="padding:4px 10px;background:#0f172a;color:#fff;border:none;border-radius:6px;font-weight:800;cursor:pointer;">Corregir a ${e.shouldBe}</button>`
                : '<span style="color:#b45309;font-weight:800;">Completa N. Cont primero</span>';
        }
        return `
            <tr data-row="${index}" style="cursor:pointer;border-top:1px solid #e2e8f0;">
                <td style="font-weight:800;">${esc(r[0])}</td><td>${esc(r[16])}</td><td>${esc(r[6])}</td>
                <td style="text-align:center;">${e.row.initial}</td><td style="text-align:center;">${e.row.stock}</td>
                <td style="text-align:center;">${e.counted.size}</td><td style="text-align:center;font-weight:900;">${e.shouldBe}</td>
                <td style="text-align:center;font-weight:900;color:${diffColor};">${e.diff > 0 ? '+' : ''}${e.diff}</td>
                <td>${e.issues.length ? `<span style="color:#b45309;font-weight:800;">${e.issues.length} por revisar</span>` : ''}${e.dropped.length ? ` <span style="color:#64748b;">${e.dropped.length} ya no cuentan</span>` : ''}</td>
                <td>${action}</td>
            </tr>
            <tr data-detail="${index}" style="display:none;background:#f8fafc;"><td colspan="10">${detailHtml(e)}</td></tr>`;
    }

    function exportCsv(list) {
        const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const lines = [['Release', 'Size', 'City', 'In', 'Saved stock', 'Counted', 'Should be', 'Difference', 'Orders without N. Cont'].map(cell).join(',')];
        list.forEach((e) => lines.push([
            e.row.raw[0], e.row.raw[16], e.row.raw[6], e.row.initial, e.row.stock, e.counted.size, e.shouldBe, e.diff,
            e.issues.filter((i) => i.blocking).length
        ].map(cell).join(',')));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
        a.download = `release-stock-audit-${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    async function confirmFix(text) {
        return window.showAppConfirm ? window.showAppConfirm({ title: 'Corregir stock', text }) : confirm(text);
    }

    async function fixRelease(e) {
        const from = e.row.stock;
        await window.applyReleaseStockDelta(e.row.id, e.diff, e.row.raw);
        e.row.stock = e.shouldBe;
        e.diff = 0;
        if (window.logActivity) window.logActivity('RELEASE_STOCK_FIXED', `Release ${e.row.raw[0]} (${e.row.raw[16]}): stock ${from} -> ${e.shouldBe} (audit)`);
    }

    window.openReleaseAudit = async function (relNo) {
        if (!isAdmin()) return;
        document.getElementById('release-audit-modal')?.remove();

        const wrap = document.createElement('div');
        wrap.id = 'release-audit-modal';
        wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.85);display:flex;align-items:center;justify-content:center;z-index:100000;font-family:Outfit,sans-serif;padding:16px;';
        wrap.innerHTML = `
            <div style="background:#fff;border-radius:16px;width:min(1100px,100%);max-height:92vh;display:flex;flex-direction:column;box-shadow:0 25px 50px -12px rgba(0,0,0,0.45);">
                <div style="padding:16px 20px;border-bottom:1px solid #e2e8f0;display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
                    <h2 style="margin:0;font-size:1.15rem;font-weight:800;color:#0f172a;flex:1;min-width:200px;">Audit release stock</h2>
                    <input id="ra-search" type="text" placeholder="Release #" value="${esc(relNo || '')}" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;width:150px;">
                    <label style="font-size:0.78rem;font-weight:700;color:#475569;"><input id="ra-only-diff" type="checkbox" ${relNo ? '' : 'checked'}> Solo diferencias o por revisar</label>
                    <button type="button" id="ra-export" style="padding:6px 12px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;font-weight:700;cursor:pointer;">Exportar CSV</button>
                    <button type="button" id="ra-fix-all" style="padding:6px 12px;background:#dc2626;color:#fff;border:none;border-radius:8px;font-weight:800;cursor:pointer;">Corregir los mostrados</button>
                    <button type="button" id="ra-close" style="padding:6px 12px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">Cerrar</button>
                </div>
                <div id="ra-body" style="padding:14px 20px;overflow:auto;font-size:0.8rem;color:#334155;">Cargando…</div>
            </div>`;
        document.body.appendChild(wrap);
        const body = wrap.querySelector('#ra-body');
        const close = () => wrap.remove();
        wrap.querySelector('#ra-close').onclick = close;
        wrap.addEventListener('click', (ev) => { if (ev.target === wrap) close(); });

        try {
            const [releases, trips] = await Promise.all([
                fetchAll(() => window.db.from('releases').select('*').or('is_deleted.eq.false,is_deleted.is.null').order('id')),
                fetchAll(() => window.db.from('trips').select(window.ReleaseStock.TRIP_COLUMNS)
                    .not('release_no', 'is', null).neq('release_no', '').neq('release_no', '---')
                    .or('is_deleted.eq.false,is_deleted.is.null').order('trip_id'))
            ]);
            report = buildReport(releases, trips);
        } catch (err) {
            console.error('[Release audit] load failed', err);
            body.textContent = 'No se pudo cargar la auditoría: ' + (err.message || err);
            return;
        }

        const visible = () => {
            const q = wrap.querySelector('#ra-search').value.trim().toUpperCase();
            const only = wrap.querySelector('#ra-only-diff').checked;
            return report.filter((e) => (!q || e.row.no.includes(q)) && (!only || e.diff !== 0 || e.issues.length));
        };

        const render = () => {
            const list = visible();
            body.innerHTML = list.length ? `
                <table style="width:100%;border-collapse:collapse;">
                    <thead><tr style="text-align:left;color:#64748b;font-size:0.7rem;text-transform:uppercase;">
                        <th>Release</th><th>Size</th><th>City</th><th>In</th><th>Saved</th><th>Counted</th><th>Should be</th><th>Diff</th><th>Notes</th><th></th>
                    </tr></thead>
                    <tbody>${list.map((e) => rowHtml(e, report.indexOf(e))).join('')}</tbody>
                </table>` : '<p style="text-align:center;color:#16a34a;font-weight:800;">Todo cuadra con los filtros actuales.</p>';
            wrap.querySelector('#ra-fix-all').style.display = list.some((e) => e.diff !== 0 && e.fixable) ? '' : 'none';
        };

        wrap.querySelector('#ra-search').addEventListener('input', render);
        wrap.querySelector('#ra-only-diff').addEventListener('change', render);
        wrap.querySelector('#ra-export').onclick = () => exportCsv(visible());

        body.addEventListener('click', async (ev) => {
            const fixBtn = ev.target.closest('[data-fix]');
            if (fixBtn) {
                const e = report[Number(fixBtn.dataset.fix)];
                if (!await confirmFix(`Release ${e.row.raw[0]} (${e.row.raw[16]}): el stock pasará de ${e.row.stock} a ${e.shouldBe}.`)) return;
                try { await fixRelease(e); } catch (err) { alert('No se pudo corregir: ' + (err.message || err)); }
                if (window.loadReleasesData) window.loadReleasesData(true);
                render();
                return;
            }
            const tr = ev.target.closest('tr[data-row]');
            if (tr) {
                const detail = body.querySelector(`tr[data-detail="${tr.dataset.row}"]`);
                if (detail) detail.style.display = detail.style.display === 'none' ? '' : 'none';
            }
        });

        wrap.querySelector('#ra-fix-all').onclick = async () => {
            const todo = visible().filter((e) => e.diff !== 0 && e.fixable);
            if (!todo.length || !await confirmFix(`Se corregirá el stock de ${todo.length} release(s) a lo que dicen sus órdenes. ¿Continuar?`)) return;
            let failed = 0;
            for (const e of todo) {
                try { await fixRelease(e); } catch (err) { failed++; console.error('[Release audit] fix failed', e.row.raw[0], err); }
            }
            if (failed) alert(`${failed} release(s) no se pudieron corregir. Revisa la consola.`);
            if (window.loadReleasesData) window.loadReleasesData(true);
            render();
        };

        render();
    };
})();
