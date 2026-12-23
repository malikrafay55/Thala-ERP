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
    let f = crate::core::http::Filter {
        limit: Some(limit),
        cursor: Some(cursor),
        q: q.map(String::from),
        module: module.map(String::from),
        ..Default::default()
    };
    super::repo::audit(tx, &f, true)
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
