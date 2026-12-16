import Database from 'better-sqlite3';

function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function seedSampleDataIfEmpty(db: Database.Database): boolean {
  const deptCount = (db.prepare('SELECT COUNT(*) AS cnt FROM departments').get() as { cnt: number }).cnt;
  if (deptCount > 0) {
    return false;
  }

  const now = new Date();
  const currYear = now.getFullYear();
  const currMonth = now.getMonth() + 1;
  const prev = getPreviousMonth(currYear, currMonth);

  const runSeed = db.transaction(() => {
    // 1. Seed Departments
    const insertDept = db.prepare(
      `INSERT INTO departments (code, name, is_central_store, sort_order) VALUES (?, ?, ?, ?)`
    );
    const centralStoreId = Number(insertDept.run('CENTRAL_STORE', 'Central Store', 1, 1).lastInsertRowid);
    const biochemId = Number(insertDept.run('BIOCHEM', 'Biochemistry', 0, 2).lastInsertRowid);
    const immunoId = Number(insertDept.run('IMMUNO', 'Immuno', 0, 3).lastInsertRowid);

    // 2. Seed Supplier CHEMEX
    const chemexId = Number(
      db
        .prepare(`INSERT INTO suppliers (name, gstin, phone, notes) VALUES (?, ?, ?, ?)`)
        .run('CHEMEX', '27AABCC1234D1Z5', '9820012345', 'Primary Reagent & Consumable Supplier')
        .lastInsertRowid
    );

    // 3. Seed Master Items (Immuno, Biochemistry, Central Store)
    const insertItem = db.prepare(`
      INSERT INTO items (
        name, department_id, category, tracking_mode, purchase_unit,
        tests_per_pack, current_rate, rate_per_tracking_unit, low_stock_threshold
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const t4Id = Number(
      insertItem.run('T4', immunoId, 'Reagents', 'TESTS', 'KIT', 100, 1500, 15, 50).lastInsertRowid
    );
    const prolactinId = Number(
      insertItem.run('PROLACTIN', immunoId, 'Reagents', 'TESTS', 'KIT', 100, 2200, 22, 50).lastInsertRowid
    );
    const kPlusId = Number(
      insertItem.run('K+', biochemId, 'Reagents', 'TESTS', 'PKT', 100, 1800, 18, 60).lastInsertRowid
    );
    const clMinusId = Number(
      insertItem.run('CL-', biochemId, 'Reagents', 'TESTS', 'PKT', 100, 1600, 16, 60).lastInsertRowid
    );

    const syringeId = Number(
      insertItem.run('SYRINGE 5 ML', centralStoreId, 'Daily Use Materials', 'PACK_UNIT', 'BOX', 1, 450, 450, 5)
        .lastInsertRowid
    );
    const plainVialId = Number(
      insertItem.run('PLAIN VIAL', centralStoreId, 'Daily Use Materials', 'PACK_UNIT', 'PKT', 1, 280, 280, 10)
        .lastInsertRowid
    );
    const edtaVialId = Number(
      insertItem.run('EDTA VIAL', centralStoreId, 'Daily Use Materials', 'PACK_UNIT', 'PKT', 1, 320, 320, 10)
        .lastInsertRowid
    );

    // 4. Seed Previous Month Closing Balances (acts as Opening Stock for Current Month)
    const insertCount = db.prepare(`
      INSERT INTO monthly_stock_counts (
        year, month, department_id, item_id, shelf_qty, in_machine_qty, total_remaining, is_opening_seed, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertLedger = db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, batch_no, expiry_mmyy, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const prevEndDate = formatYmd(prev.year, prev.month, 28);
    const openingSeeds: Array<[number, number, number, number, number, string]> = [
      [immunoId, t4Id, 80, 20, 15, 'Day-1 Opening Balance (Immuno)'],
      [immunoId, prolactinId, 100, 25, 22, 'Day-1 Opening Balance (Immuno)'],
      [biochemId, kPlusId, 90, 30, 18, 'Day-1 Opening Balance (Biochemistry)'],
      [biochemId, clMinusId, 75, 25, 16, 'Day-1 Opening Balance (Biochemistry)'],
      [centralStoreId, syringeId, 20, 0, 450, 'Day-1 Opening Balance (Central Store)'],
      [centralStoreId, plainVialId, 30, 0, 280, 'Day-1 Opening Balance (Central Store)'],
      [centralStoreId, edtaVialId, 25, 0, 320, 'Day-1 Opening Balance (Central Store)'],
      [biochemId, edtaVialId, 4, 0, 320, 'Day-1 Opening Balance (Biochemistry Dept)'],
    ];

    for (const [deptId, itemId, shelf, machine, unitCost, note] of openingSeeds) {
      const total = shelf + machine;
      const countId = Number(
        insertCount.run(prev.year, prev.month, deptId, itemId, shelf, machine, total, note).lastInsertRowid
      );
      insertLedger.run(
        prevEndDate,
        prev.year,
        prev.month,
        itemId,
        deptId,
        'OPENING',
        'monthly_stock_counts',
        countId,
        total,
        unitCost,
        null,
        null,
        note
      );
    }

    // 5. Seed a Sample CHEMEX Supplier Bill in Current Month
    // Matches prompt example: Buying 2 Packs/Kits of a 100-test reagent at ₹1,500/pack (incl. GST)
    // Base Rate = 1339.29 + 12% GST ≈ 1500.00 -> adds 200 Tests and sets Rate/Test = ₹15.00
    const billDate = formatYmd(currYear, currMonth, 5);
    const invTotal = 2 * 1500 + 2 * 1800 + 10 * 320; // 3000 + 3600 + 3200 = 9800
    const invoiceId = Number(
      db
        .prepare(`
          INSERT INTO purchase_invoices (
            invoice_date, year, month, supplier_id, invoice_number, total_amount, source_type, notes
          ) VALUES (?, ?, ?, ?, ?, ?, 'MANUAL', ?)
        `)
        .run(
          billDate,
          currYear,
          currMonth,
          chemexId,
          `CMX-${currYear}-${String(currMonth).padStart(2, '0')}01`,
          invTotal,
          'Sample seeded CHEMEX invoice'
        ).lastInsertRowid
    );

    const insertInvLine = db.prepare(`
      INSERT INTO purchase_invoice_items (
        invoice_id, item_id, department_id, qty_purchased, batch_no, expiry_mmyy,
        base_rate, gst_percent, landed_unit_cost, line_total, units_added, rate_per_tracking_unit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Line 1: T4 (2 Kits * 100 Tests = 200 Tests, 1339.29 + 12% = 1500.00/Kit => ₹15.00/Test)
    const t4LineId = Number(
      insertInvLine.run(invoiceId, t4Id, immunoId, 2, 'T4-B2611', '11/27', 1339.29, 12, 1500, 3000, 200, 15)
        .lastInsertRowid
    );
    insertLedger.run(
      billDate,
      currYear,
      currMonth,
      t4Id,
      immunoId,
      'PURCHASE',
      'purchase_invoice_items',
      t4LineId,
      200,
      15,
      'T4-B2611',
      '11/27',
      `CHEMEX CMX-${currYear}-${String(currMonth).padStart(2, '0')}01`
    );

    // Line 2: K+ (2 Packs * 100 Tests = 200 Tests, 1607.14 + 12% = 1800.00/Pack => ₹18.00/Test)
    const kLineId = Number(
      insertInvLine.run(invoiceId, kPlusId, biochemId, 2, 'KP-2609', '09/27', 1607.14, 12, 1800, 3600, 200, 18)
        .lastInsertRowid
    );
    insertLedger.run(
      billDate,
      currYear,
      currMonth,
      kPlusId,
      biochemId,
      'PURCHASE',
      'purchase_invoice_items',
      kLineId,
      200,
      18,
      'KP-2609',
      '09/27',
      `CHEMEX CMX-${currYear}-${String(currMonth).padStart(2, '0')}01`
    );

    // Line 3: EDTA VIAL (10 PKT into Central Store, 304.76 + 5% = 320.00/PKT)
    const edtaLineId = Number(
      insertInvLine.run(invoiceId, edtaVialId, centralStoreId, 10, 'ED-2610', '10/28', 304.76, 5, 320, 3200, 10, 320)
        .lastInsertRowid
    );
    insertLedger.run(
      billDate,
      currYear,
      currMonth,
      edtaVialId,
      centralStoreId,
      'PURCHASE',
      'purchase_invoice_items',
      edtaLineId,
      10,
      320,
      'ED-2610',
      '10/28',
      `CHEMEX CMX-${currYear}-${String(currMonth).padStart(2, '0')}01`
    );

    // 6. Seed Sample Central Store Issues (Store -> Biochemistry / Immuno)
    const issueDate = formatYmd(currYear, currMonth, 8);
    const issueId1 = Number(
      db
        .prepare(`
          INSERT INTO store_issues (
            issue_date, year, month, item_id, from_department_id, to_department_id,
            qty, unit_rate_snapshot, total_value, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(issueDate, currYear, currMonth, edtaVialId, centralStoreId, biochemId, 6, 320, 1920, 'Routine Biochem bench stock')
        .lastInsertRowid
    );
    insertLedger.run(
      issueDate,
      currYear,
      currMonth,
      edtaVialId,
      centralStoreId,
      'ISSUE_OUT',
      'store_issues',
      issueId1,
      -6,
      320,
      null,
      null,
      'Issued to Biochemistry'
    );
    insertLedger.run(
      issueDate,
      currYear,
      currMonth,
      edtaVialId,
      biochemId,
      'ISSUE_IN',
      'store_issues',
      issueId1,
      6,
      320,
      null,
      null,
      'Received from Central Store'
    );

    const issueId2 = Number(
      db
        .prepare(`
          INSERT INTO store_issues (
            issue_date, year, month, item_id, from_department_id, to_department_id,
            qty, unit_rate_snapshot, total_value, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(issueDate, currYear, currMonth, syringeId, centralStoreId, immunoId, 4, 450, 1800, 'Phlebotomy & Immuno draw')
        .lastInsertRowid
    );
    insertLedger.run(
      issueDate,
      currYear,
      currMonth,
      syringeId,
      centralStoreId,
      'ISSUE_OUT',
      'store_issues',
      issueId2,
      -4,
      450,
      null,
      null,
      'Issued to Immuno'
    );
    insertLedger.run(
      issueDate,
      currYear,
      currMonth,
      syringeId,
      immunoId,
      'ISSUE_IN',
      'store_issues',
      issueId2,
      4,
      450,
      null,
      null,
      'Received from Central Store'
    );

    // 7. Seed default app settings
    db.prepare(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('auto_check_updates', 'true')`).run();
  });

  runSeed();
  return true;
}
