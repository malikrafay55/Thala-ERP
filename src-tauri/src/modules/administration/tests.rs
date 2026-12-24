#[test]
fn manager_defaults() {
    let m = crate::core::rbac::defaults(false);
    assert_eq!(m.len(), 16);
    assert_eq!(m["administration"], "none");
}

type Row = (String, String, String, Option<String>);
async fn audit_page(
    tx: &mut crate::core::Tx<'_>,
    q: Option<&str>,
    limit: u32,
    cursor: u32,
    module: Option<&str>,
) -> Vec<Row> {
    audit_page_as(tx, q, limit, cursor, module, true).await
}
async fn audit_page_as(
    tx: &mut crate::core::Tx<'_>,
    q: Option<&str>,
    limit: u32,
    cursor: u32,
    module: Option<&str>,
    admin: bool,
) -> Vec<Row> {
    let f = crate::core::http::Filter {
        limit: Some(limit),
        cursor: Some(cursor),
        q: q.map(String::from),
        module: module.map(String::from),
        ..Default::default()
    };
    super::repo::audit(tx, &f, admin)
        .await
        .unwrap()
        .into_iter()
        .map(|r| (r.id, r.actor_label, r.record_label, r.reason))
        .collect()
}

/// The audit log reads and labels only the requested page when there is no search. Every page must
/// equal the same page of the fully labelled list (what a search that matches every entry reads),
/// including entries written in the same millisecond, and a search still finds labelled records.
#[tokio::test]
async fn audit_page_without_search_equals_the_fully_labelled_list() {
    let db = crate::core::db::memory().await.unwrap();
    let mut tx = db.begin().await.unwrap();
    let admin = crate::core::id();
    let clerk = crate::core::id();
    for (id, name, role) in [
        (&admin, "audit-admin", "super_admin"),
        (&clerk, "audit-clerk", "manager"),
    ] {
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',?2,?3,'unused',?4,1)")
            .bind(id).bind(&admin).bind(name).bind(role).execute(&mut *tx).await.unwrap();
    }
    for i in 0..130 {
        // Users are labelled by name; other ids fall back to "Record".
        let record = match i % 4 {
            0 => clerk.clone(),
            1 => admin.clone(),
            _ => crate::core::id(),
        };
        let actor = if i % 5 == 0 { &clerk } else { &admin };
        let module = if i % 3 == 0 { "administration" } else { "labs" };
        let reason = format!("entry {i}");
        crate::core::audit::log(&mut tx, actor, module, &record, "CREATE", Some(&reason))
            .await
            .unwrap();
    }
    // (limit, cursor, module filter, entries the filter allows)
    for (limit, cursor, module, total) in [
        (25, 0, None, 130),
        (25, 25, None, 130),
        (100, 100, None, 130),
        (7, 126, None, 130),
        (10, 5, Some("administration"), 44),
    ] {
        let page = audit_page(&mut tx, None, limit, cursor, module).await;
        let labelled = audit_page(&mut tx, Some(" "), limit, cursor, module).await;
        assert_eq!(page, labelled, "page {limit}/{cursor}/{module:?}");
        // The repository returns one extra row so the route knows another page follows.
        assert_eq!(
            page.len(),
            (limit as usize + 1).min(total - cursor as usize)
        );
    }
    let named = audit_page(&mut tx, None, 100, 0, None).await;
    assert!(named.iter().any(|r| r.2 == "audit-clerk"));
    assert!(named.iter().any(|r| r.2 == "Record"));
    // Entries made by the clerk (26) or about the clerk (33), 7 of them both.
    let found = audit_page(&mut tx, Some("audit-clerk"), 100, 0, None).await;
    assert_eq!(found.len(), 52);
    assert!(found
        .iter()
        .all(|r| r.1.starts_with("audit-clerk") || r.2 == "audit-clerk"));
}

/// Without a search the audit page walks index audit_recent (migration 016) newest first instead
/// of sorting the whole log, with and without the area filter a restricted manager gets.
#[tokio::test]
async fn audit_page_reads_the_newest_entries_through_an_index() {
    let db = crate::core::db::memory().await.unwrap();
    for area in [None, Some(r#"["labs"]"#)] {
        let plan: Vec<String> = sqlx::query(&format!(
            "EXPLAIN QUERY PLAN {}",
            super::repo::audit_sql(false)
        ))
        .bind(None::<String>)
        .bind(None::<String>)
        .bind(None::<String>)
        .bind(None::<String>)
        .bind(true)
        .bind(None::<String>)
        .bind(26)
        .bind(0)
        .bind(area)
        .fetch_all(&db)
        .await
        .unwrap()
        .iter()
        .map(|r| sqlx::Row::get::<String, _>(r, 3))
        .collect();
        assert!(
            plan.iter().any(|p| p.contains("USING INDEX audit_recent")),
            "{plan:?}"
        );
    }
}

/// A search pages the matching entries first and labels only that page. On a log with thousands
/// of entries every search answers exactly what labelling every entry would, page by page, and
/// the entries are read newest first through index audit_recent.
#[tokio::test]
async fn audit_search_pages_before_labelling_and_matches_the_full_search() {
    let db = crate::core::db::memory().await.unwrap();
    let mut tx = db.begin().await.unwrap();
    let admin = crate::core::id();
    let clerk = crate::core::id();
    for (id, name, role) in [
        (&admin, "search-admin", "super_admin"),
        (&clerk, "search-clerk", "manager"),
    ] {
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?2,?3,'unused',?4,1)")
            .bind(id).bind(&admin).bind(name).bind(role).execute(&mut *tx).await.unwrap();
    }
    let tehsil: String = sqlx::query_scalar("SELECT id FROM tehsils LIMIT 1")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    let village = crate::core::id();
    sqlx::query("INSERT INTO villages(id,created_at,updated_at,created_by,tehsil_id,name) VALUES(?,'t','t',?,?,'Synthetic Village')")
        .bind(&village).bind(&admin).bind(&tehsil).execute(&mut *tx).await.unwrap();
    let mut donors = vec![];
    for i in 0..40 {
        let d = crate::core::id();
        sqlx::query("INSERT INTO blood_donors(id,created_by,created_at,updated_at,name,blood_group,phone,village_id,dob,gender,status) VALUES(?1,?2,'t','t',?3,'B+','03001234567',?4,'1990-01-01','male','eligible')")
            .bind(&d).bind(&admin).bind(format!("Donor Kamran {i:02}")).bind(&village).execute(&mut *tx).await.unwrap();
        donors.push(d);
    }
    let counter = crate::core::id();
    sqlx::query("INSERT INTO code_counters(id,created_at,updated_at,created_by,prefix,year,last_number) VALUES(?,'t','t',?,'SYN',2026,1)")
        .bind(&counter)
        .bind(&admin)
        .execute(&mut *tx)
        .await
        .unwrap();
    for i in 0..4000 {
        let record = match i % 7 {
            0 => donors[i % donors.len()].clone(),
            1 => clerk.clone(),
            2 => "license-mode".to_string(),
            3 if i % 19 == 3 => counter.clone(),
            _ => crate::core::id(),
        };
        let actor = if i % 5 == 0 { &clerk } else { &admin };
        let reason = format!(
            "entry {i} {}",
            if i % 11 == 0 { "zakat note" } else { "plain" }
        );
        // Some entries get the fallback labels: sign-in sessions and support sessions.
        let module = if i % 13 == 4 { "auth" } else { "labs" };
        let action = if i % 17 == 5 {
            "VENDOR_SUPPORT"
        } else {
            "UPDATE"
        };
        crate::core::audit::log(&mut tx, actor, module, &record, action, Some(&reason))
            .await
            .unwrap();
    }
    for q in [
        "kamran 0",
        "Kamran",
        "search-clerk",
        "ZAKAT",
        "manager",
        "licence",
        "entry 39",
        "nothing-like-this",
        "B+)",
        // Several words: a donor's full name, a full label, words spanning the actor and the
        // label or the label and the reason, words in another order, a fallback word with
        // another word, only fallback words, repeated spaces and a tab.
        "Donor Kamran 07",
        "Donor Kamran 07 (B+)",
        "search-admin (Super Admin) Donor Kamran 14",
        "Super Admin) Donor",
        "(B+) entry 0",
        "B+) entry 77 zakat note",
        "zakat note",
        "entry 39 zakat",
        "Kamran Donor",
        "kamran record",
        "Record entry 3",
        "sign-in session",
        "session",
        "Support session entry",
        "number sequence",
        "Number sequence entry 1",
        "record",
        "rec",
        "Sign-in session entry 4",
        "Donor  Kamran",
        "Kamran\t07",
        "a b c d e f g h i j kamran",
    ] {
        let mode = super::repo::search_mode(Some(q));
        for (limit, cursor, admin) in [
            (25, 0, true),
            (25, 25, true),
            (100, 300, true),
            (25, 0, false),
            (100, 100, false),
        ] {
            let page = audit_page_as(&mut tx, Some(q), limit, cursor, None, admin).await;
            // The same page from the query that labels every entry first.
            let f = crate::core::http::Filter {
                limit: Some(limit),
                cursor: Some(cursor),
                q: Some(q.into()),
                ..Default::default()
            };
            let full: Vec<Row> =
                sqlx::query_as::<_, super::models::AuditLog>(&super::repo::audit_sql(true))
                    .bind(None::<String>)
                    .bind(None::<String>)
                    .bind(None::<String>)
                    .bind(None::<String>)
                    .bind(admin)
                    .bind(&f.q)
                    .bind(f.limit() + 1)
                    .bind(f.start())
                    .bind(None::<String>)
                    .fetch_all(&mut *tx)
                    .await
                    .unwrap()
                    .into_iter()
                    .map(|mut r| {
                        crate::core::audit::describe(&mut r);
                        (r.id, r.actor_label, r.record_label, r.reason)
                    })
                    .collect();
            assert_eq!(page, full, "{q} {limit}/{cursor} admin {admin} {mode:?}");
        }
    }
    assert_eq!(
        super::repo::search_mode(Some("Kamran")),
        super::repo::Search::Candidates
    );
    assert_eq!(
        super::repo::search_mode(Some("rec")),
        super::repo::Search::Words(0)
    );
    assert_eq!(
        super::repo::search_mode(Some("kamran 0")),
        super::repo::Search::Words(2)
    );
    assert_eq!(
        super::repo::search_mode(Some("kamran record")),
        super::repo::Search::Words(1)
    );
    assert_eq!(
        super::repo::search_mode(Some("sign-in session")),
        super::repo::Search::Words(2)
    );
    assert_eq!(
        super::repo::search_mode(Some("   ")),
        super::repo::Search::None
    );
    assert_eq!(
        super::repo::search_words("k1 k2 k3 record k4 k5 rec k6 k7 k8 k9"),
        vec!["k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8"]
    );
    // Matches the cases above actually found, so the comparison is not of empty lists only.
    for (q, at_least) in [
        ("Donor Kamran 07", 1),
        ("search-admin (Super Admin) Donor Kamran 14", 1),
        ("B+) entry 77 zakat note", 1),
        ("Kamran record", 0),
        ("sign-in session", 1),
        ("support session", 1),
        ("number sequence", 1),
    ] {
        assert!(
            audit_page(&mut tx, Some(q), 100, 0, None).await.len() >= at_least,
            "{q}"
        );
    }
    assert_eq!(
        super::repo::search_mode(Some("")),
        super::repo::Search::None
    );
    assert!(
        audit_page(&mut tx, Some("Kamran"), 100, 0, None)
            .await
            .len()
            > 100
    );
    // The one-word and several-word searches walk the newest entries through the index and
    // never label the whole log first.
    for (search, q, words) in [
        (super::repo::Search::Candidates, "kamran", vec![]),
        (
            super::repo::Search::Words(2),
            "donor kamran",
            vec!["donor", "kamran"],
        ),
    ] {
        let sql = format!(
            "EXPLAIN QUERY PLAN {}",
            super::repo::audit_query(search, &words)
        );
        let mut query = sqlx::query(&sql)
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(true)
            .bind(q)
            .bind(26)
            .bind(0)
            .bind(None::<String>);
        for w in &words {
            query = query.bind(*w);
        }
        let plan: Vec<String> = query
            .fetch_all(&mut *tx)
            .await
            .unwrap()
            .iter()
            .map(|r| sqlx::Row::get::<String, _>(r, 3))
            .collect();
        assert!(
            plan.iter()
                .any(|p| p.contains("SCAN l USING INDEX audit_recent")),
            "{search:?} {plan:?}"
        );
    }
}
