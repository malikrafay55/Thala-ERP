//! AJK upgrade: seeded districts and tehsils, duplicate villages and merge, safe delete and
//! restore of children and donors, and the AJK Area Map summary. Synthetic records only.
use axum::{
    body::{to_bytes, Body},
    http::Request,
    Router,
};
use serde_json::{json, Value};
use std::sync::Arc;
use thalas::{
    core::{db, id, licensing::Policy, storage::*, SYSTEM_ACTOR},
    App,
};
use tower::ServiceExt;

const SEED: &str = include_str!("../migrations/004_ajk_districts_tehsils_seed.sql");

struct Client {
    router: Router,
    setup: String,
    token: String,
}
impl Client {
    async fn call(&self, method: &str, path: &str, data: Value, revision: &str) -> (u16, Value) {
        let mut req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .method(method)
            .header("host", "localhost")
            .header("x-setup", &self.setup)
            .header("authorization", format!("Bearer {}", self.token))
            .header("idempotency-key", id())
            .header("content-type", "application/json");
        if !revision.is_empty() {
            req = req.header("if-match", revision);
        }
        let r = self
            .router
            .clone()
            .oneshot(req.body(Body::from(data.to_string())).unwrap())
            .await
            .unwrap();
        let code = r.status().as_u16();
        let body = to_bytes(r.into_body(), 4_000_000).await.unwrap();
        (code, serde_json::from_slice(&body).unwrap_or(Value::Null))
    }
    async fn send(&self, method: &str, path: &str, data: Value, rev: &str, status: u16) -> Value {
        let (code, v) = self.call(method, path, data, rev).await;
        assert_eq!(code, status, "{method} {path} {v}");
        if status >= 400 {
            assert!(v["error"]["code"].is_string(), "{v}");
            return v["error"].clone();
        }
        v["data"].clone()
    }
    async fn post(&self, path: &str, data: Value, status: u16) -> Value {
        self.send("POST", path, data, "", status).await
    }
    async fn get(&self, path: &str, status: u16) -> Value {
        self.send("GET", path, Value::Null, "", status).await
    }
    async fn delete(&self, path: &str, reason: &str, rev: &str, status: u16) -> Value {
        self.send("DELETE", path, json!({ "reason": reason }), rev, status)
            .await
    }
    async fn restore(&self, path: &str, rev: &str, status: u16) -> Value {
        self.send(
            "POST",
            &format!("{path}/restore"),
            json!({"reason":"Archived by mistake"}),
            rev,
            status,
        )
        .await
    }
    async fn login(router: Router, setup: String, user: &str, password: &str) -> Client {
        let mut c = Client {
            router,
            setup,
            token: String::new(),
        };
        c.token = c
            .post(
                "auth/login",
                json!({"username":user,"password":password}),
                200,
            )
            .await["token"]
            .as_str()
            .unwrap()
            .into();
        c
    }
    /// Manager account with the default template plus the given grants.
    async fn restricted(&self, grants: &[(&str, &str)]) -> Client {
        let name = id();
        let u = self
            .post(
                "users",
                json!({"username":name,"password":"synthetic-only-123","role":"manager"}),
                201,
            )
            .await;
        let mut matrix = thalas::core::rbac::defaults(false);
        for (k, v) in grants {
            matrix.insert(k.to_string(), v.to_string());
        }
        self.send(
            "PUT",
            &format!("users/{}/permissions", s(&u["id"])),
            json!(matrix),
            s(&u["updated_at"]),
            200,
        )
        .await;
        Client::login(
            self.router.clone(),
            String::new(),
            &name,
            "synthetic-only-123",
        )
        .await
    }
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn day(n: i64) -> String {
    (thalas::modules::registration::service::today() + chrono::Duration::days(n)).to_string()
}
fn find<'a>(rows: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    list(rows).iter().find(|x| x[field] == value)
}
struct Fixture {
    c: Client,
    app: App,
    db: sqlx::SqlitePool,
    _dir: tempfile::TempDir,
}
async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let app = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let router = thalas::router(app.clone(), "localhost".into(), "http://localhost:5173");
    let c = Client {
        router: router.clone(),
        setup: app.setup.clone(),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"admin","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    let c = Client::login(router, app.setup.clone(), "admin", "synthetic-1234").await;
    Fixture {
        c,
        app,
        db,
        _dir: dir,
    }
}
/// Seeded district and tehsil ids by name.
async fn place(c: &Client, district: &str, tehsil: &str) -> (String, String) {
    let d = c.get("districts", 200).await;
    let d = s(&find(&d, "name", district).unwrap()["id"]).to_string();
    let t = c.get("tehsils?limit=100", 200).await;
    let t = list(&t)
        .iter()
        .find(|x| x["name"] == tehsil && x["district_id"] == d.as_str())
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    (d, t)
}
fn intake(name: &str, village: &str, group: &str, blood: bool, cnic: &str) -> Value {
    json!({"patient":{"full_name":name,"dob":"2018-05-01","gender":"female","blood_group":group,
        "address":"Synthetic","village_id":village,"phone":"0300-0000000","lifecycle_status":"active",
        "status_date":"2025-01-01","diagnosis":"Beta Thalassemia Major"},
        "family":{"father_name":format!("{name} Father"),"father_cnic":cnic,"father_alive":true,
        "members":4,"earners":1,"affected_children":1,"housing":"shared","tier":"partial","income_paisa":10000},
        "support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,
        "blood_transfusion_support":blood,"financial_assistance":false},"media_ids":[]})
}
fn blood_donor(name: &str, village: &str, group: &str, status: &str) -> Value {
    json!({"name":name,"village_id":village,"blood_group":group,"phone":"03000000000",
        "gender":"male","dob":"1990-01-01","status":status})
}

#[tokio::test]
async fn seed_is_complete_idempotent_and_owned_by_hidden_system_user() {
    let f = fixture().await;
    let c = &f.c;
    let districts = c.get("districts", 200).await;
    let names: Vec<&str> = list(&districts).iter().map(|x| s(&x["name"])).collect();
    assert_eq!(names.len(), 11);
    assert_eq!(names[0], "Kotli", "Kotli is pinned first");
    assert_eq!(names[10], "Outside AJK", "Outside AJK is listed last");
    for d in [
        "Mirpur",
        "Bhimber",
        "Poonch",
        "Sudhnoti",
        "Bagh",
        "Haveli",
        "Muzaffarabad",
        "Jhelum Valley (Hattian)",
        "Neelum",
    ] {
        assert!(names.contains(&d), "missing district {d}");
    }
    let tehsils = c.get("tehsils?limit=100", 200).await;
    assert_eq!(list(&tehsils).len(), 38);
    let kotli = s(&districts[0]["id"]);
    let kotli_tehsils: Vec<&str> = list(&tehsils)
        .iter()
        .filter(|t| t["district_id"] == kotli)
        .map(|t| s(&t["name"]))
        .collect();
    assert_eq!(
        kotli_tehsils,
        [
            "Kotli",
            "Sehnsa",
            "Charhoi",
            "Khuiratta",
            "Fatehpur Thakiala (Nakyal)",
            "Duliah Jattan"
        ]
    );
    // Seed rows belong to the hidden system actor, which can never sign in or be listed.
    let owners: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT created_by FROM districts UNION SELECT DISTINCT created_by FROM tehsils",
    )
    .fetch_all(&f.db)
    .await
    .unwrap();
    assert_eq!(owners, [SYSTEM_ACTOR]);
    c.post(
        "auth/login",
        json!({"username":"system","password":"disabled"}),
        401,
    )
    .await;
    assert!(list(&c.get("users", 200).await)
        .iter()
        .all(|u| u["id"] != SYSTEM_ACTOR));
    // Re-running the seed, including after staff retyped a tehsil in other casing, adds nothing.
    sqlx::query("UPDATE tehsils SET name=' sehnsa ' WHERE name='Sehnsa'")
        .execute(&f.db)
        .await
        .unwrap();
    for _ in 0..2 {
        sqlx::raw_sql(SEED).execute(&f.db).await.unwrap();
    }
    let count = |t: &'static str| {
        let db = f.db.clone();
        async move {
            sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {t}")))
                .fetch_one(&db)
                .await
                .unwrap()
        }
    };
    assert_eq!(count("districts").await, 11);
    assert_eq!(count("tehsils").await, 38);
    assert_eq!(
        s(&c.get("districts", 200).await[0]["name"]),
        "Kotli",
        "order survives a re-run"
    );
}

#[tokio::test]
async fn first_setup_ignores_the_system_user() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let app = App::new(
        db,
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let c = Client {
        router: thalas::router(app.clone(), "localhost".into(), "http://localhost:5173"),
        setup: app.setup.clone(),
        token: String::new(),
    };
    assert_eq!(c.get("setup", 200).await, json!(true));
    c.post(
        "setup",
        json!({"username":"admin","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    assert_eq!(c.get("setup", 200).await, json!(false));
}

#[tokio::test]
async fn duplicate_villages_need_a_sub_area_and_merge_moves_every_record() {
    let f = fixture().await;
    let c = &f.c;
    let (district, tehsil) = place(c, "Kotli", "Sehnsa").await;
    let (_, other_tehsil) = place(c, "Kotli", "Charhoi").await;
    let a = c
        .post("villages", json!({"name":"Dhanna","tehsil_id":tehsil}), 201)
        .await;
    let e = c
        .post(
            "villages",
            json!({"name":" dhanna ","tehsil_id":tehsil}),
            409,
        )
        .await;
    assert_eq!(e["code"], "DUPLICATE_PLACE");
    let b = c
        .post(
            "villages",
            json!({"name":"Dhanna","tehsil_id":tehsil,"sub_area":"UC Sarsawa"}),
            201,
        )
        .await;
    assert_eq!(b["sub_area"], "UC Sarsawa");
    c.post(
        "villages",
        json!({"name":"DHANNA","tehsil_id":tehsil,"sub_area":" uc sarsawa "}),
        409,
    )
    .await;
    // The same name is fine in another tehsil, and a sub-area is only for villages.
    let elsewhere = c
        .post(
            "villages",
            json!({"name":"Dhanna","tehsil_id":other_tehsil}),
            201,
        )
        .await;
    c.post(
        "tehsils",
        json!({"name":"X","district_id":district,"sub_area":"UC"}),
        400,
    )
    .await;
    // Renaming into a clash is refused; clearing the qualifier would clash with village A.
    c.send(
        "PATCH",
        &format!("villages/{}", s(&b["id"])),
        json!({"sub_area":null,"reason":"Typo"}),
        s(&b["updated_at"]),
        409,
    )
    .await;

    let b_id = s(&b["id"]).to_string();
    let child = c
        .post(
            "patients",
            intake("Merge Child", &b_id, "B+", true, "00000-0000000-1"),
            201,
        )
        .await;
    let donor = c
        .post(
            "blood-donors",
            blood_donor("Merge Donor", &b_id, "B+", "eligible"),
            201,
        )
        .await;
    let giver = c
        .post(
            "financial-donors",
            json!({"name":"Merge Giver","kind":"one_time","pledge_paisa":0,
                "district_id":district,"tehsil_id":tehsil,"village_id":b_id}),
            201,
        )
        .await;
    let merge =
        json!({"source_village_id":b_id,"target_village_id":a["id"],"reason":"Same village"});
    let manager = c.restricted(&[("locations", "full_void")]).await;
    manager
        .post("locations/villages/merge", merge.clone(), 403)
        .await;
    let mut bad = merge.clone();
    bad["reason"] = json!("  ");
    c.post("locations/villages/merge", bad, 400).await;
    let mut across = merge.clone();
    across["target_village_id"] = elsewhere["id"].clone();
    c.post("locations/villages/merge", across, 422).await;
    let mut same = merge.clone();
    same["target_village_id"] = json!(b_id);
    c.post("locations/villages/merge", same, 400).await;

    let r = c.post("locations/villages/merge", merge.clone(), 200).await;
    assert_eq!(
        (
            r["patients"].as_u64(),
            r["blood_donors"].as_u64(),
            r["financial_donors"].as_u64()
        ),
        (Some(1), Some(1), Some(1))
    );
    assert_eq!(r["target"]["id"], a["id"]);
    let villages = c.get("villages?limit=100", 200).await;
    assert!(find(&villages, "id", &b_id).is_none(), "source retired");
    let profile = c.get(&format!("patients/{}", s(&child["id"])), 200).await;
    assert_eq!(profile["patient"]["village_id"], a["id"]);
    let d = c
        .get(&format!("blood-donors/{}", s(&donor["id"])), 200)
        .await;
    assert_eq!(d["village_id"], a["id"]);
    let g = c.get("financial-donors", 200).await;
    assert_eq!(
        find(&g, "id", s(&giver["id"])).unwrap()["village_id"],
        a["id"]
    );
    let audits: Vec<(String, String)> = sqlx::query_as(
        "SELECT module,action FROM audit_logs WHERE (action='MERGE' AND record_id=?1) OR reason LIKE 'Village merged:%' ORDER BY module",
    )
    .bind(&b_id)
    .fetch_all(&f.db)
    .await
    .unwrap();
    assert_eq!(audits.len(), 4, "{audits:?}");
    assert!(audits.contains(&("locations".into(), "MERGE".into())));
    // Merging again fails, and the retired qualifier can be reused for a real new village.
    c.post("locations/villages/merge", merge, 404).await;
    c.post(
        "villages",
        json!({"name":"Dhanna","tehsil_id":tehsil,"sub_area":"UC Sarsawa"}),
        201,
    )
    .await;
}

#[tokio::test]
async fn soft_delete_and_restore_children_and_donors() {
    let f = fixture().await;
    let c = &f.c;
    let (district, tehsil) = place(c, "Kotli", "Kotli").await;
    let v = c
        .post(
            "villages",
            json!({"name":"Archive Test","tehsil_id":tehsil}),
            201,
        )
        .await;
    let v = s(&v["id"]).to_string();
    let child = c
        .post(
            "patients",
            intake("Archive Child", &v, "A+", true, "00000-0000000-2"),
            201,
        )
        .await;
    let pid = s(&child["id"]).to_string();
    c.post(
        "transfusions",
        json!({"patient_id":pid,"due_on":day(3)}),
        201,
    )
    .await;
    let donor = c
        .post(
            "blood-donors",
            blood_donor("Archive Donor", &v, "A+", "eligible"),
            201,
        )
        .await;
    let did = s(&donor["id"]).to_string();
    let giver = c
        .post(
            "financial-donors",
            json!({"name":"Archive Giver","kind":"one_time","pledge_paisa":0,
                "district_id":district,"tehsil_id":tehsil,"village_id":v}),
            201,
        )
        .await;
    let gid = s(&giver["id"]).to_string();
    let cash = c.get("payment-accounts", 200).await[0]["id"].clone();
    c.post(
        "donations",
        json!({"donor_id":gid,"amount_paisa":250050,"fund":"general","method":"cash",
            "received_on":day(0),"account_id":cash}),
        201,
    )
    .await;
    let month = &day(0)[..7];
    let vouchers = list(&c.get("vouchers", 200).await).len();
    let balances = c.get("balances", 200).await;

    // Everything is visible before archiving.
    let kotli = |m: &Value| find(&m["districts"], "id", &district).unwrap().clone();
    let m = kotli(&c.get("locations/map-summary", 200).await);
    assert_eq!(m["active_children"], 1);
    assert_eq!(m["upcoming_blood_demand_30d"], 1);
    assert_eq!(m["blood_donors_total"], 1);
    assert_eq!(m["financial_donors_count"], 1);
    assert_eq!(m["total_donations_pkr"], 2500);
    assert_eq!(
        c.get(&format!("dashboard?month={month}"), 200).await["active"],
        1
    );
    let demand = c.get("demand", 200).await;
    assert_eq!(find(&demand, "group", "A+").unwrap()["active"], 1);
    assert_eq!(find(&demand, "group", "A+").unwrap()["ready"], 1);
    assert!(find(
        &c.get("alerts?queue=transfusion", 200).await,
        "patient_id",
        &pid
    )
    .is_some());

    // RBAC, reason, revision and emergency mode.
    let editor = c
        .restricted(&[
            ("registration", "edit"),
            ("blood_donors", "edit"),
            ("donations", "edit"),
        ])
        .await;
    editor
        .delete(
            &format!("patients/{pid}"),
            "Duplicate",
            s(&child["updated_at"]),
            403,
        )
        .await;
    editor
        .delete(
            &format!("blood-donors/{did}"),
            "Duplicate",
            s(&donor["updated_at"]),
            403,
        )
        .await;
    editor
        .delete(
            &format!("financial-donors/{gid}"),
            "Duplicate",
            s(&giver["updated_at"]),
            403,
        )
        .await;
    c.delete(
        &format!("patients/{pid}"),
        "   ",
        s(&child["updated_at"]),
        400,
    )
    .await;
    c.delete(&format!("patients/{pid}"), "Duplicate", "", 428)
        .await;
    c.delete(&format!("patients/{pid}"), "Duplicate", "stale", 412)
        .await;
    let mut locked = f.app.clone();
    locked.policy = Arc::new(Policy::new(
        None,
        "test".into(),
        vec![],
        vec![],
        b"k",
        false,
    ));
    let locked = Client::login(
        thalas::router(locked, "localhost".into(), "http://localhost:5173"),
        String::new(),
        "admin",
        "synthetic-1234",
    )
    .await;
    let e = locked
        .delete(
            &format!("patients/{pid}"),
            "Duplicate",
            s(&child["updated_at"]),
            403,
        )
        .await;
    assert_eq!(e["code"], "EMERGENCY_MODE");
    // The printable patient file is an output: refused in emergency mode, full or donor copy,
    // while the record itself stays readable.
    for copy in ["", "?copy=donor_safe"] {
        let e = locked
            .get(&format!("patients/{pid}/print{copy}"), 403)
            .await;
        assert_eq!(e["code"], "EMERGENCY_MODE");
    }
    locked.get(&format!("patients/{pid}"), 200).await;
    c.get(&format!("patients/{pid}/print"), 200).await;

    // A manager with full_void may archive; only Super Admin may restore.
    let voider = c.restricted(&[("registration", "full_void")]).await;
    let archived = voider
        .delete(
            &format!("patients/{pid}"),
            "Registered twice",
            s(&child["updated_at"]),
            200,
        )
        .await;
    assert_eq!(archived["kind"], "patient");
    c.delete(
        &format!("blood-donors/{did}"),
        "Moved abroad",
        s(&donor["updated_at"]),
        200,
    )
    .await;
    c.delete(
        &format!("financial-donors/{gid}"),
        "Test entry",
        s(&giver["updated_at"]),
        200,
    )
    .await;

    // Gone from every downstream view.
    assert!(list(&c.get("patients", 200).await)
        .iter()
        .all(|x| x["id"] != pid.as_str()));
    assert!(list(&c.get("patients?q=Archive", 200).await).is_empty());
    c.get(&format!("patients/{pid}"), 404).await;
    assert!(find(
        &c.get("alerts?queue=transfusion", 200).await,
        "patient_id",
        &pid
    )
    .is_none());
    let demand = c.get("demand", 200).await;
    assert_eq!(find(&demand, "group", "A+").unwrap()["active"], 0);
    assert_eq!(
        find(&demand, "group", "A+").unwrap()["ready"],
        0,
        "archived donor not counted"
    );
    assert_eq!(
        c.get(&format!("dashboard?month={month}"), 200).await["active"],
        0
    );
    assert!(find(&c.get("blood-donors", 200).await, "id", &did).is_none());
    assert!(list(&c.get("demand/A%2B/donors", 200).await).is_empty());
    assert!(find(&c.get("financial-donors", 200).await, "id", &gid).is_none());
    let m = kotli(&c.get("locations/map-summary", 200).await);
    for k in [
        "active_children",
        "upcoming_blood_demand_30d",
        "blood_donors_total",
        "blood_donors_eligible_today",
        "financial_donors_count",
        "total_donations_pkr",
    ] {
        assert_eq!(m[k], 0, "{k}");
    }
    // Posted vouchers and balances are untouched.
    assert_eq!(list(&c.get("vouchers", 200).await).len(), vouchers);
    assert_eq!(c.get("balances", 200).await, balances);

    // Recycle bin and audit trail.
    let bin = c.get("admin/deleted-records", 200).await;
    assert_eq!(list(&bin).len(), 3);
    let row = find(&bin, "id", &pid).unwrap().clone();
    assert_eq!(row["reason"], "Registered twice");
    assert_eq!(row["kind"], "patient");
    assert_eq!(s(&row["area"]), "Archive Test, Kotli");
    assert_ne!(row["deleted_by"], "admin");
    c.restricted(&[("administration", "none")])
        .await
        .get("admin/deleted-records", 403)
        .await;
    let audits: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE action='SOFT_DELETE'")
            .fetch_one(&f.db)
            .await
            .unwrap();
    assert_eq!(audits, 3);

    // Restore: Super Admin only, blocked in emergency mode, needs the archived revision.
    let rev = |id: &str| s(&find(&bin, "id", id).unwrap()["updated_at"]).to_string();
    voider
        .restore(&format!("patients/{pid}"), &rev(&pid), 403)
        .await;
    locked
        .restore(&format!("patients/{pid}"), &rev(&pid), 403)
        .await;
    c.restore(&format!("patients/{pid}"), "stale", 412).await;
    c.restore(&format!("patients/{pid}"), &rev(&pid), 200).await;
    c.restore(&format!("patients/{pid}"), &rev(&pid), 404).await;
    c.restore(&format!("blood-donors/{did}"), &rev(&did), 200)
        .await;
    c.restore(&format!("financial-donors/{gid}"), &rev(&gid), 200)
        .await;
    assert!(list(&c.get("admin/deleted-records", 200).await).is_empty());
    let restores: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_logs WHERE action='RESTORE' AND module IN ('registration','blood_donors','donations')",
    )
    .fetch_one(&f.db)
    .await
    .unwrap();
    assert_eq!(restores, 3);
    let m = kotli(&c.get("locations/map-summary", 200).await);
    assert_eq!(m["active_children"], 1);
    assert_eq!(m["blood_donors_total"], 1);
    assert_eq!(m["financial_donors_count"], 1);
    assert_eq!(m["total_donations_pkr"], 2500);
    assert_eq!(
        c.get(&format!("dashboard?month={month}"), 200).await["active"],
        1
    );
}

#[tokio::test]
async fn place_lines_drop_a_part_that_repeats_the_one_before() {
    let f = fixture().await;
    let c = &f.c;
    let (_, dadyal) = place(c, "Mirpur", "Dadyal").await;
    let v = s(&c
        .post("villages", json!({"name":"Dadyal","tehsil_id":dadyal}), 201)
        .await["id"])
    .to_string();
    let k = s(&c
        .post(
            "patients",
            intake("Place Child", &v, "O+", true, "00000-0000000-7"),
            201,
        )
        .await["id"])
    .to_string();
    c.post(
        "transfusions",
        json!({"patient_id":k,"due_on":day(-1)}),
        201,
    )
    .await;
    let rows = c.get("alerts", 200).await;
    let row = find(&rows, "patient_id", &k).unwrap();
    assert_eq!(row["place"], "Dadyal");
    assert!(!s(&row["summary"]).contains("Dadyal, Dadyal"));
    assert!(s(&row["summary"]).ends_with(", Dadyal"));
    let profile = c.get(&format!("patients/{k}"), 200).await;
    assert_eq!(profile["area"], "Dadyal, Mirpur");
    // A village whose name differs from its tehsil keeps every part.
    let other = s(&c
        .post(
            "villages",
            json!({"name":"Place Other","tehsil_id":dadyal}),
            201,
        )
        .await["id"])
    .to_string();
    let k2 = s(&c
        .post(
            "patients",
            intake("Place Child Two", &other, "O+", true, "00000-0000000-8"),
            201,
        )
        .await["id"])
    .to_string();
    let profile = c.get(&format!("patients/{k2}"), 200).await;
    assert_eq!(profile["area"], "Place Other, Dadyal, Mirpur");
    // The directory carries the Hb before the latest transfusion, for transfusions.V only.
    for (on, hb) in [(day(-60), 8.1), (day(-30), 7.4)] {
        c.post(
            "transfusions",
            json!({"patient_id":k2,"performed_on":on,"facility":"Synthetic","transfused_group":"O+",
                "pre_hb":hb,"quantity":1,"unit":"units","reaction":"none"}),
            201,
        )
        .await;
    }
    let rows = c.get("patients?q=Place%20Child", 200).await;
    let hit = find(&rows, "id", &k2).unwrap();
    assert_eq!(hit["last_hb"], 7.4);
    assert_eq!(hit["last_hb_on"], day(-30));
    assert!(find(&rows, "id", &k).unwrap()["last_hb"].is_null());
    let blind = c.restricted(&[("transfusions", "none")]).await;
    let rows = blind.get("patients?q=Place%20Child", 200).await;
    assert!(find(&rows, "id", &k2).unwrap()["last_hb"].is_null());
    assert!(find(&rows, "id", &k2).unwrap()["last_hb_on"].is_null());
}

#[tokio::test]
async fn map_summary_rolls_up_villages_tehsils_districts_and_outside_ajk() {
    let f = fixture().await;
    let c = &f.c;
    let (kotli, kotli_t) = place(c, "Kotli", "Kotli").await;
    let (_, sehnsa) = place(c, "Kotli", "Sehnsa").await;
    let (mirpur, dadyal) = place(c, "Mirpur", "Dadyal").await;
    let (outside, pindi) = place(c, "Outside AJK", "Rawalpindi / Islamabad").await;
    let village = |t: String, n: &'static str| async move {
        s(&c.post("villages", json!({"name":n,"tehsil_id":t}), 201)
            .await["id"])
        .to_string()
    };
    let v1 = village(kotli_t.clone(), "Map One").await;
    let v2 = village(kotli_t.clone(), "Map Two").await;
    let v3 = village(sehnsa.clone(), "Map Three").await;
    let v4 = village(dadyal.clone(), "Map Four").await;
    let v5 = village(pindi.clone(), "Map Five").await;
    // Children: two in v1 (one due in 10 days, one overdue), one in v3 without blood support,
    // one in v4 whose transfusion is 40 days out, one referral outside AJK, one inactive.
    let mut n = 0;
    let mut child = |v: String, blood: bool| {
        n += 1;
        let cnic = format!("00000-0000000-{n}");
        async move {
            s(&c.post(
                "patients",
                intake(&format!("Map Child {n}"), &v, "O+", blood, &cnic),
                201,
            )
            .await["id"])
            .to_string()
        }
    };
    let k1 = child(v1.clone(), true).await;
    let k2 = child(v1.clone(), true).await;
    let _k3 = child(v3.clone(), false).await;
    let k4 = child(v4.clone(), true).await;
    let _k5 = child(v5.clone(), true).await;
    let k6 = child(v2.clone(), true).await;
    for (k, due) in [(&k1, 10), (&k2, -5), (&k4, 40)] {
        c.post(
            "transfusions",
            json!({"patient_id":k,"due_on":day(due)}),
            201,
        )
        .await;
    }
    let p6 = c.get(&format!("patients/{k6}"), 200).await;
    c.send(
        "POST",
        &format!("patients/{k6}/lifecycle"),
        json!({"lifecycle_status":"deceased","status_date":day(0),"status_note":"Synthetic"}),
        s(&p6["patient"]["updated_at"]),
        200,
    )
    .await;
    // Blood donors: one eligible and one deferred in v2.
    c.post(
        "blood-donors",
        blood_donor("Ready", &v2, "O+", "eligible"),
        201,
    )
    .await;
    c.post(
        "blood-donors",
        {
            let mut d = blood_donor("Deferred", &v2, "O+", "temporarily_deferred");
            d["reason"] = json!("Low haemoglobin");
            d
        },
        201,
    )
    .await;
    // NGO donors: placed in v3 with cash, bank, in-kind and a voided gift; one placed only at
    // Mirpur district level; one in the UK and one with no placement or country.
    let cash = c.get("payment-accounts", 200).await[0]["id"].clone();
    let giver = |body: Value| async move {
        s(&c.post("financial-donors", body, 201).await["id"]).to_string()
    };
    let local = giver(
        json!({"name":"Local","kind":"monthly","pledge_paisa":100000,"pledge_start":day(0),
        "district_id":kotli,"tehsil_id":sehnsa,"village_id":v3}),
    )
    .await;
    let district_only = giver(
        json!({"name":"Mirpur Trust","kind":"institutional","pledge_paisa":0,"district_id":mirpur}),
    )
    .await;
    let uk = giver(json!({"name":"UK","kind":"one_time","pledge_paisa":0,"city":"Bradford","country":"United Kingdom"})).await;
    giver(json!({"name":"Unknown","kind":"one_time","pledge_paisa":0})).await;
    let gift = |donor: &str, paisa: i64, method: &str| {
        let account = if method == "in_kind" {
            Value::Null
        } else {
            cash.clone()
        };
        json!({"donor_id":donor,"amount_paisa":paisa,"fund":"general","method":method,
            "received_on":day(0),"account_id":account})
    };
    c.post("donations", gift(&local, 100099, "cash"), 201).await;
    c.post("donations", gift(&local, 50000, "cash"), 201).await;
    c.post("donations", gift(&local, 70000, "in_kind"), 201)
        .await;
    let voided = c.post("donations", gift(&local, 900000, "cash"), 201).await;
    c.post("donations", gift(&district_only, 20000, "cash"), 201)
        .await;
    c.post("donations", gift(&uk, 1234567, "cash"), 201).await;
    let vouchers = c.get("vouchers", 200).await;
    let v = list(&vouchers)
        .iter()
        .find(|x| x["donation_id"] == voided["id"])
        .unwrap();
    c.send(
        "POST",
        &format!("vouchers/{}/void", s(&v["id"])),
        json!({"reason":"Entered twice"}),
        s(&v["updated_at"]),
        200,
    )
    .await;

    let m = c.get("locations/map-summary", 200).await;
    let at = |level: &str, id: &str| find(&m[level], "id", id).unwrap().clone();
    let one = at("villages", &v1);
    assert_eq!(one["active_children"], 2);
    assert_eq!(
        one["upcoming_blood_demand_30d"], 2,
        "overdue counts as upcoming"
    );
    assert_eq!(one["children_by_support"]["blood_transfusion_support"], 2);
    let two = at("villages", &v2);
    assert_eq!(two["active_children"], 0, "deceased child excluded");
    assert_eq!(two["blood_donors_total"], 2);
    assert_eq!(two["blood_donors_eligible_today"], 1);
    let three = at("villages", &v3);
    assert_eq!(three["children_by_support"]["blood_transfusion_support"], 0);
    assert_eq!(three["financial_donors_count"], 1);
    assert_eq!(
        three["total_donations_pkr"], 1500,
        "whole rupees, no in-kind or voided"
    );
    let four = at("villages", &v4);
    assert_eq!(
        four["upcoming_blood_demand_30d"], 0,
        "40 days is outside the window"
    );
    let t = at("tehsils", &kotli_t);
    assert_eq!(t["active_children"], 2);
    assert_eq!(t["blood_donors_total"], 2);
    let d = at("districts", &kotli);
    assert_eq!(d["active_children"], 3);
    assert_eq!(d["upcoming_blood_demand_30d"], 2);
    assert_eq!(d["blood_donors_total"], 2);
    assert_eq!(d["financial_donors_count"], 1);
    assert_eq!(d["total_donations_pkr"], 1500);
    assert_eq!(d["outside_ajk"], false);
    let mp = at("districts", &mirpur);
    assert_eq!(mp["active_children"], 1);
    assert_eq!(mp["financial_donors_count"], 1);
    assert_eq!(mp["total_donations_pkr"], 200);
    let out = at("districts", &outside);
    assert_eq!(out["outside_ajk"], true);
    assert_eq!(out["active_children"], 1);
    let o = &m["outside_ajk_summary"];
    assert_eq!(o["active_children"], 1);
    assert_eq!(o["financial_donors_count"], 2);
    assert_eq!(o["total_donations_pkr"], 12345);
    let by_country = &o["by_country"];
    assert_eq!(
        find(by_country, "country", "United Kingdom").unwrap()["total_donations_pkr"],
        12345
    );
    assert_eq!(
        find(by_country, "country", "Not recorded").unwrap()["financial_donors"],
        1
    );
    // Sections the caller cannot view are null, not zero.
    let limited = c
        .restricted(&[
            ("locations", "view"),
            ("donations", "none"),
            ("blood_donors", "none"),
        ])
        .await;
    let lm = limited.get("locations/map-summary", 200).await;
    let ld = find(&lm["districts"], "id", &kotli).unwrap();
    assert_eq!(ld["active_children"], 3);
    assert!(ld["financial_donors_count"].is_null());
    assert!(ld["total_donations_pkr"].is_null());
    assert!(ld["blood_donors_total"].is_null());
    assert!(lm["outside_ajk_summary"]["by_country"].is_null());
    c.restricted(&[("locations", "none")])
        .await
        .get("locations/map-summary", 403)
        .await;
}
