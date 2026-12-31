use axum::{
    body::{to_bytes, Body},
    http::Request,
    Router,
};
use serde_json::{json, Value};
use thalas::{
    core::{db, id, storage::*},
    App,
};
use tower::ServiceExt;
struct Client {
    router: Router,
    setup: String,
    token: String,
}
impl Client {
    async fn send(
        &self,
        method: &str,
        path: &str,
        data: Value,
        revision: &str,
        status: u16,
    ) -> Value {
        let req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .method(method)
            .header("host", "localhost")
            .header("x-setup", &self.setup)
            .header("authorization", format!("Bearer {}", self.token))
            .header("idempotency-key", id())
            .header("if-match", revision)
            .header("content-type", "application/json")
            .body(Body::from(data.to_string()))
            .unwrap();
        let r = self.router.clone().oneshot(req).await.unwrap();
        let code = r.status();
        let body = to_bytes(r.into_body(), 1000000).await.unwrap();
        assert_eq!(code, status, "{path} {}", String::from_utf8_lossy(&body));
        let v: Value = serde_json::from_slice(&body).unwrap();
        if status >= 400 {
            assert!(v["error"]["code"].is_string())
        }
        v["data"].clone()
    }
    /// Error code of a refused request.
    async fn refused(
        &self,
        method: &str,
        path: &str,
        data: Value,
        revision: &str,
        status: u16,
    ) -> String {
        let req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .method(method)
            .header("host", "localhost")
            .header("x-setup", &self.setup)
            .header("authorization", format!("Bearer {}", self.token))
            .header("idempotency-key", id())
            .header("if-match", revision)
            .header("content-type", "application/json")
            .body(Body::from(data.to_string()))
            .unwrap();
        let r = self.router.clone().oneshot(req).await.unwrap();
        assert_eq!(r.status(), status, "{path}");
        let v: Value =
            serde_json::from_slice(&to_bytes(r.into_body(), 1000000).await.unwrap()).unwrap();
        v["error"]["code"].as_str().unwrap_or_default().to_string()
    }
    async fn post(&self, path: &str, data: Value, status: u16) -> Value {
        self.send("POST", path, data, "", status).await
    }
    async fn get(&self, path: &str, status: u16) -> Value {
        self.send("GET", path, Value::Null, "", status).await
    }
    /// GET returning the status and the whole envelope, including meta.next_cursor.
    async fn envelope(&self, path: &str) -> (u16, Value) {
        let req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .header("host", "localhost")
            .header("authorization", format!("Bearer {}", self.token))
            .body(Body::empty())
            .unwrap();
        let r = self.router.clone().oneshot(req).await.unwrap();
        let code = r.status().as_u16();
        let body = to_bytes(r.into_body(), 10_000_000).await.unwrap();
        (code, serde_json::from_slice(&body).unwrap())
    }
}
#[tokio::test]
async fn setup_login_grants_revocation_and_location_integrity() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let state = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().to_owned(), &"ab".repeat(32)).unwrap(),
    );
    let mut c = Client {
        setup: state.setup.clone(),
        router: thalas::router(state, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    c.get("users", 401).await;
    let mut seed =
        json!({"username":"testadmin","password":"synthetic-example","role":"super_admin"});
    c.post("setup", seed.clone(), 201).await;
    c.post("setup", seed.clone(), 403).await;
    seed.as_object_mut().unwrap().remove("role");
    c.post(
        "auth/login",
        json!({"username":"testadmin","password":"wrong"}),
        401,
    )
    .await;
    let admin = c.post("auth/login", seed, 200).await;
    c.token = admin["token"].as_str().unwrap().into();
    let u = c
        .post(
            "users",
            json!({"username":"manager","password":"synthetic-secret","role":"manager"}),
            201,
        )
        .await;
    assert!(u.get("password_hash").is_none());
    let credentials = json!({"username":"manager","password":"synthetic-secret"});
    let m = c.post("auth/login", credentials.clone(), 200).await;
    let mut manager = Client {
        setup: String::new(),
        router: c.router.clone(),
        token: m["token"].as_str().unwrap().into(),
    };
    manager.get("users", 403).await;
    manager.get("audit-logs", 403).await;
    let d = manager.post("districts", json!({"name":"Demo"}), 201).await;
    manager.post("districts", json!({"name":"Demo"}), 409).await;
    manager
        .post("tehsils", json!({"name":"Missing","district_id":id()}), 404)
        .await;
    let t = manager
        .post("tehsils", json!({"name":"T","district_id":d["id"]}), 201)
        .await;
    let v = manager
        .post("villages", json!({"name":"V","tehsil_id":t["id"]}), 201)
        .await;
    assert_eq!(manager.get("villages", 200).await[0]["name"], "V");
    let counts = manager.get("locations/counts", 200).await;
    let counted: Vec<&str> = counts
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["id"].as_str().unwrap())
        .collect();
    for created in [&d, &t, &v] {
        assert!(counted.contains(&created["id"].as_str().unwrap()));
    }
    let path = format!("districts/{}/retire", d["id"].as_str().unwrap());
    manager
        .send(
            "POST",
            &path,
            json!({"reason":"test"}),
            d["updated_at"].as_str().unwrap(),
            409,
        )
        .await;
    let path = format!("users/{}/permissions", u["id"].as_str().unwrap());
    let mut matrix = m["permissions"].clone();
    matrix["locations"] = json!("view");
    c.send("PUT", &path, matrix.clone(), "stale", 412).await;
    c.send("PUT", &path, matrix, u["updated_at"].as_str().unwrap(), 200)
        .await;
    manager.get("districts", 401).await;
    manager.token = c.post("auth/login", credentials, 200).await["token"]
        .as_str()
        .unwrap()
        .into();
    manager.get("districts", 200).await;
    manager
        .post("districts", json!({"name":"Denied"}), 403)
        .await;
    manager
        .post(
            "auth/password",
            json!({"current_password":"synthetic-secret","new_password":"new-demo-example"}),
            200,
        )
        .await;
    manager.get("auth/me", 401).await;
    manager
        .post(
            "auth/login",
            json!({"username":"manager","password":"synthetic-secret"}),
            401,
        )
        .await;
    let session = manager
        .post(
            "auth/login",
            json!({"username":"manager","password":"new-demo-example"}),
            200,
        )
        .await;
    manager.token = session["token"].as_str().unwrap().into();
    manager.post("auth/logout", json!({}), 200).await;
    manager.get("auth/me", 401).await;
    c.send(
        "PATCH",
        &format!("users/{}", admin["user"]["id"].as_str().unwrap()),
        json!({"active":false}),
        admin["user"]["updated_at"].as_str().unwrap(),
        409,
    )
    .await;
    assert_eq!(
        c.get("audit-logs?module=locations", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        3
    );
    let before = c.get("districts", 200).await.as_array().unwrap().len();
    sqlx::query("CREATE TRIGGER deny_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'test'); END").execute(&db).await.unwrap();
    c.post("districts", json!({"name":"Rollback"}), 500).await;
    let after = c.get("districts", 200).await;
    assert_eq!(after.as_array().unwrap().len(), before);
    assert!(after
        .as_array()
        .unwrap()
        .iter()
        .all(|x| x["name"] != "Rollback"));
}
#[tokio::test]
async fn reject_untrusted_origin_host_and_bootstrap() {
    let dir = tempfile::tempdir().unwrap();
    let state = App::new(
        db::memory().await.unwrap(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let api = thalas::router(state, "localhost".into(), "http://localhost:5173");
    for (host, origin) in [
        ("localhost", "http://other.invalid"),
        ("other.invalid", "http://localhost:5173"),
    ] {
        let req = Request::builder()
            .uri("/api/v1/setup")
            .header("host", host)
            .header("origin", origin)
            .body(Body::empty())
            .unwrap();
        assert_eq!(api.clone().oneshot(req).await.unwrap().status(), 403);
    }
    let c = Client {
        router: api,
        setup: "untrusted".into(),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"user","password":"test-passphrase","role":"super_admin"}),
        403,
    )
    .await;
    assert_eq!(c.get("setup", 200).await, true);
}
#[test]
fn scoped_media() {
    let dir = tempfile::tempdir().unwrap();
    let fs = LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap();
    let owner = uuid::Uuid::new_v4();
    assert!(fs.stage(owner, "image/jpeg", b"bad").is_err());
    let obj = fs.stage(owner, "application/pdf", b"%PDF-test").unwrap();
    assert!(fs.commit(uuid::Uuid::new_v4(), &obj).is_err());
    fs.commit(owner, &obj).unwrap();
    assert!(fs.open(uuid::Uuid::new_v4(), &obj).is_err());
    assert_eq!(fs.open(owner, &obj).unwrap(), b"%PDF-test");
    let path = dir
        .path()
        .join(owner.to_string())
        .join(format!("{}.media", obj.id));
    let mut bytes = std::fs::read(&path).unwrap();
    assert!(!bytes.windows(9).any(|w| w == b"%PDF-test"));
    let other = LocalFsStorage::new(dir.path().into(), &"cd".repeat(32)).unwrap();
    assert!(other.open(owner, &obj).is_err());
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&path, bytes).unwrap();
    assert!(fs.open(owner, &obj).is_err());
    std::fs::write(&path, b"%PDF-test").unwrap();
    fs.protect_legacy(&obj).unwrap();
    fs.protect_legacy(&obj).unwrap();
    assert_ne!(std::fs::read(path).unwrap(), b"%PDF-test");
    assert_eq!(fs.open(owner, &obj).unwrap(), b"%PDF-test");
}
#[tokio::test]
async fn intake_duplicate_rollback_siblings_and_support() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let s = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let mut c = Client {
        setup: s.setup.clone(),
        router: thalas::router(s, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"staff","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    c.token = c
        .post(
            "auth/login",
            json!({"username":"staff","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    let d = c.post("districts", json!({"name":"D"}), 201).await;
    let t = c
        .post("tehsils", json!({"name":"T","district_id":d["id"]}), 201)
        .await;
    let v = c
        .post("villages", json!({"name":"V","tehsil_id":t["id"]}), 201)
        .await;
    let mut body = json!({"patient":{"full_name":"Demo Child","dob":"2018-05-01","gender":"female","blood_group":"A+","address":"Synthetic","village_id":v["id"],"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"father_name":"Demo Father","father_cnic":"00000-0000000-0","father_alive":true,"members":4,"earners":1,"affected_children":2,"housing":"rented","tier":"partial","income_paisa":10000},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,"financial_assistance":false},"media_ids":[]});
    let uid = id();
    let (status, reply) = c.keyed("patients", &body, &uid).await;
    assert_eq!(status, 201);
    let first = reply["data"].clone();
    assert_eq!(c.keyed("patients", &body, &uid).await.1["data"], first);
    body["patient"]["full_name"] = json!("  DEMO   child ");
    assert_eq!(c.keyed("patients", &body, &uid).await.0, 409);
    body["family"]["father_cnic"] = json!("0000000000000");
    c.post("patients", body.clone(), 409).await;
    assert_eq!(c.get("families", 200).await.as_array().unwrap().len(), 1);
    let mut family = body["family"].clone();
    body["family"] = json!({"id":first["family_id"]});
    body["patient"]["full_name"] = json!("Sibling");
    let second = c.post("patients", body.clone(), 201).await;
    assert!(second["reg_no"].as_str().unwrap().ends_with("-0002"));
    let url = format!("patients/{}", first["id"].as_str().unwrap());
    let profile = c.get(&url, 200).await;
    assert_eq!(profile["siblings"][0]["id"], second["id"]);
    family["father_name"] = json!("Updated Father");
    c.send(
        "PATCH",
        &format!("families/{}", first["family_id"].as_str().unwrap()),
        json!({"family":family,"reason":"Correct household"}),
        profile["family"]["updated_at"].as_str().unwrap(),
        200,
    )
    .await;
    for q in ["Updated", "0300000", "REG-"] {
        assert_eq!(
            c.get(&format!("patients?q={q}"), 200)
                .await
                .as_array()
                .unwrap()
                .len(),
            2
        )
    }
    let mut support = body["support"].clone();
    support["effective_on"] = json!("2099-01-01");
    support["free_medicines"] = json!(false);
    c.send(
        "POST",
        &format!("{url}/support"),
        support,
        first["updated_at"].as_str().unwrap(),
        200,
    )
    .await;
    assert_eq!(c.get(&url, 200).await["support"]["free_medicines"], true);
    assert_eq!(
        c.get(&format!("{url}/support"), 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let current = c.get(&url, 200).await;
    let rev = current["patient"]["updated_at"].as_str().unwrap();
    c.send(
        "PATCH",
        &url,
        json!({"family_id":id(),"reason":"invalid"}),
        rev,
        400,
    )
    .await;
    c.send(
        "PATCH",
        &url,
        json!({"dob":"2099-01-01","reason":"invalid"}),
        rev,
        400,
    )
    .await;
    c.send(
        "POST",
        &format!("{url}/lifecycle"),
        json!({"lifecycle_status":"deceased","status_date":"2010-01-01","status_note":"Synthetic"}),
        rev,
        400,
    )
    .await;
    c.send(
        "POST",
        &format!("{url}/lifecycle"),
        json!({"lifecycle_status":"transferred","status_date":"2025-02-01","status_note":"  "}),
        rev,
        400,
    )
    .await;
    let changed = c
        .send(
            "POST",
            &format!("{url}/lifecycle"),
            json!({"lifecycle_status":"transferred","status_date":"2025-02-01","status_note":"Moved"}),
            rev,
            200,
        )
        .await;
    c.send(
        "PATCH",
        &url,
        json!({"allergies":"demo","reason":"test"}),
        rev,
        412,
    )
    .await;
    let rev = changed["updated_at"].as_str().unwrap();
    let changed = c
        .send(
            "PATCH",
            &url,
            json!({"allergies":"demo","reason":"test"}),
            rev,
            200,
        )
        .await;
    assert_eq!(c.get(&url, 200).await["warnings"][0], "Allergies: demo");
    let rev = changed["updated_at"].as_str().unwrap();
    let part="--demo\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nb_form\r\n--demo\r\nContent-Disposition: form-data; name=\"owner_kind\"\r\n\r\npatient\r\n--demo\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.pdf\"\r\nContent-Type: application/pdf\r\n\r\n%PDF-synthetic\r\n--demo--\r\n";
    let req = Request::builder()
        .uri("/api/v1/media")
        .method("POST")
        .header("host", "localhost")
        .header("authorization", format!("Bearer {}", c.token))
        .header("content-type", "multipart/form-data; boundary=demo")
        .body(Body::from(part))
        .unwrap();
    let result = c.router.clone().oneshot(req).await.unwrap();
    assert_eq!(result.status(), 201);
    let result: Value =
        serde_json::from_slice(&to_bytes(result.into_body(), 4096).await.unwrap()).unwrap();
    let file = &result["data"]["id"];
    let download = format!("media/{}", file.as_str().unwrap());
    c.get(&download, 404).await;
    let path = format!("{url}/documents");
    c.send("POST", &path, json!({"media_ids":[file,id()]}), rev, 403)
        .await;
    assert_eq!(c.get(&path, 200).await, json!([]));
    c.send("POST", &path, json!({"media_ids":[file]}), rev, 200)
        .await;
    assert_eq!(c.get(&path, 200).await[0]["id"], *file);
    let output = json!({"format":"a4","id":first["id"],"from":"2025-01-01","to":"2025-01-01"});
    let printed = c.post("outputs/patient-file", output.clone(), 200).await;
    assert_eq!(printed["sections"]["history"].as_array().unwrap().len(), 1);
    assert_eq!(printed["sections"]["documents"], json!([]));
    assert!(c
        .post("outputs/registration-slip", output.clone(), 200)
        .await["sections"]["family"]
        .is_null());
    c.post(
        "outputs/patient-file",
        json!({"format":"a4","id":first["id"],"from":"2026-02-01","to":"2026-01-01"}),
        400,
    )
    .await;
    let u = c
        .post(
            "users",
            json!({"username":"limited","password":"synthetic-1234","role":"manager"}),
            201,
        )
        .await;
    let mut m = thalas::core::rbac::defaults(false);
    m.insert("registration".into(), "none".into());
    c.send(
        "PUT",
        &format!("users/{}/permissions", u["id"].as_str().unwrap()),
        json!(m),
        u["updated_at"].as_str().unwrap(),
        200,
    )
    .await;
    let limited = Client {
        router: c.router.clone(),
        setup: String::new(),
        token: c
            .post(
                "auth/login",
                json!({"username":"limited","password":"synthetic-1234"}),
                200,
            )
            .await["token"]
            .as_str()
            .unwrap()
            .into(),
    };
    limited.get(&path, 403).await;
    limited.get(&download, 403).await;
    limited.post("patients", body.clone(), 403).await;
    let restricted = limited.post("outputs/patient-file", output, 200).await;
    assert!(restricted["sections"]["family"].is_null());
    assert_eq!(restricted["sections"]["documents"], json!([]));
    let mut left = body.clone();
    let mut right = body.clone();
    left["patient"]["full_name"] = json!("Concurrent One");
    right["patient"]["full_name"] = json!("Concurrent Two");
    let (one, two) = tokio::join!(
        c.post("patients", left, 201),
        c.post("patients", right, 201)
    );
    assert_ne!(one["reg_no"], two["reg_no"]);
    let mut duplicate = body.clone();
    duplicate["confirm_duplicate"] = json!(true);
    let confirmed = c.post("patients", duplicate, 201).await;
    assert_eq!(confirmed["family_id"], first["family_id"]);
    body["patient"]["full_name"] = json!("Invalid");
    body["support"]["monthly_stipend_pkr"] = json!(500);
    c.post("patients", body, 400).await;
    assert_eq!(c.get("patients", 200).await.as_array().unwrap().len(), 5);
}
impl Client {
    async fn upload(&self, purpose: &str, kind: &str) -> Value {
        let part="--demo\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nb_form\r\n--demo\r\nContent-Disposition: form-data; name=\"owner_kind\"\r\n\r\npatient\r\n--demo\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.pdf\"\r\nContent-Type: application/pdf\r\n\r\n%PDF-synthetic\r\n--demo--\r\n";
        let req = Request::builder()
            .uri("/api/v1/media")
            .method("POST")
            .header("host", "localhost")
            .header("authorization", format!("Bearer {}", self.token))
            .header("content-type", "multipart/form-data; boundary=demo")
            .body(Body::from(
                part.replace("b_form", purpose).replace("patient", kind),
            ))
            .unwrap();
        let result = self.router.clone().oneshot(req).await.unwrap();
        assert_eq!(result.status(), 201);
        let result: Value =
            serde_json::from_slice(&to_bytes(result.into_body(), 4096).await.unwrap()).unwrap();
        result["data"]["id"].clone()
    }
    async fn fixture() -> (Self, tempfile::TempDir, String, sqlx::SqlitePool) {
        Self::stock_fixture(false).await
    }
    async fn stock_fixture(file: bool) -> (Self, tempfile::TempDir, String, sqlx::SqlitePool) {
        let dir = tempfile::tempdir().unwrap();
        let db = if file {
            db::open(&dir.path().join("stock.db"), &"ab".repeat(32))
                .await
                .unwrap()
        } else {
            db::memory().await.unwrap()
        };
        let s = App::new(
            db.clone(),
            LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
        );
        let mut c = Client {
            setup: s.setup.clone(),
            router: thalas::router(s, "localhost".into(), "http://localhost:5173"),
            token: String::new(),
        };
        c.post(
            "setup",
            json!({"username":"staff","password":"synthetic-1234","role":"super_admin"}),
            201,
        )
        .await;
        c.token = c
            .post(
                "auth/login",
                json!({"username":"staff","password":"synthetic-1234"}),
                200,
            )
            .await["token"]
            .as_str()
            .unwrap()
            .into();
        let d = c.post("districts", json!({"name":"D"}), 201).await;
        let t = c
            .post("tehsils", json!({"name":"T","district_id":d["id"]}), 201)
            .await;
        let v = c
            .post("villages", json!({"name":"V","tehsil_id":t["id"]}), 201)
            .await;
        let body = json!({"patient":{"full_name":"Demo Child","dob":"2018-05-01","gender":"female","blood_group":"A+","address":"Synthetic","village_id":v["id"],"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"father_name":"Demo Father","father_cnic":"00000-0000000-0","father_alive":true,"members":4,"earners":1,"affected_children":2,"housing":"rented","tier":"partial","income_paisa":10000},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,"financial_assistance":false},"media_ids":[]});
        let first = c.post("patients", body.clone(), 201).await;

        (c, dir, first["id"].as_str().unwrap().into(), db)
    }
}
fn key(r: &Value) -> &str {
    r["id"].as_str().unwrap()
}
fn rev(r: &Value) -> &str {
    r["updated_at"].as_str().unwrap()
}
#[tokio::test]
async fn early_completion_and_provisional_donor_hold() {
    let (c, _dir, p, _) = Client::fixture().await;
    let d = c.donor(&p, "A+").await;
    let url = format!("blood-donors/{}", key(&d));
    c.post("transfusions", json!({"patient_id":p,"due_on":day(2)}), 201)
        .await;
    let mut event = json!({"patient_id":p,"performed_on":day(-89),"facility":"Demo",
        "transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units",
        "reaction":"none","next_due_on":day(12),"actual_donor_id":key(&d)});
    let limited = c.restricted(&[("blood_donors", "none")]).await;
    limited.post("transfusions", event.clone(), 403).await;
    c.post("transfusions", event.clone(), 409).await;
    assert_eq!(c.get(&url, 200).await["ready"], true);
    event["due_on"] = json!(day(2));
    let completed = c.post("transfusions", event, 201).await;
    let donor = c.get(&url, 200).await;
    assert_eq!(donor["ready"], false);
    assert_eq!(donor["next_eligible_date"], day(1));
    assert!(donor["last_donation_date"].is_null());
    let donation =
        json!({"donor_id":key(&d),"donated_on":day(-90),"transfusion_id":key(&completed)});
    c.post("blood-donations", donation, 201).await;
    let confirmed = c.get(&url, 200).await;
    assert_eq!(confirmed["ready"], true);
    assert_eq!(confirmed["next_eligible_date"], day(0));
    assert_eq!(
        c.get("transfusions", 200).await.as_array().unwrap().len(),
        2
    );
}

#[tokio::test]
async fn clinical_supersession() {
    let (c, _dir, p, db) = Client::fixture().await;
    c.post("consultations", json!({"patient_id":p,"scheduled_on":"2024-02-08","status":"scheduled","doctor":"Other","facility":"Centre","purpose":"Test"}),201).await;
    for day in ["2024-02-09", "2024-02-10", "2024-02-11"] {
        if day == "2024-02-10" {
            c.post("transfusions", json!({"patient_id":p,"due_on":day}), 201)
                .await;
        }
        c.post("consultations", json!({"patient_id":p,"scheduled_on":day,"status":"scheduled","doctor":"Demo","facility":"Centre","purpose":"Test"}), 201).await;
    }
    let unscheduled = json!({"patient_id":p,"performed_on":"2024-02-10","facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","next_due_on":"2024-02-11"});
    c.post("transfusions", unscheduled, 409).await;
    assert_eq!(count(&db,"SELECT count(*) FROM transfusions WHERE performed_on IS NULL AND deleted_at IS NULL AND due_on='2024-02-10'").await,1);
    c.post("transfusions",json!({"patient_id":p,"due_on":"2024-02-10","performed_on":"2024-02-10","facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","next_due_on":"2024-02-11"}),201).await;
    c.post("consultations",json!({"patient_id":p,"scheduled_on":"2024-02-10","completed_on":"2024-02-10","status":"completed","doctor":"Demo","facility":"Centre","purpose":"Test"}),201).await;
    for path in ["transfusions", "consultations"] {
        assert_eq!(
            c.get(path, 200).await.as_array().unwrap().len(),
            if path == "consultations" { 3 } else { 2 }
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_logs WHERE reason='Superseded by completion'"
        )
        .fetch_one(&db)
        .await
        .unwrap(),
        3
    );
}

#[tokio::test]
async fn profile_summary_cuts_lists_in_sql_and_keeps_full_totals() {
    let (c, _dir, p, db) = Client::fixture().await;
    let url = format!("patients/{p}");
    // An old checkup still scheduled, a done transfusion with a slip, then 101 newer checkups.
    let old = c.post("consultations", json!({"patient_id":p,"scheduled_on":"2020-01-06","status":"scheduled","doctor":"Demo","facility":"Centre","purpose":"Test"}), 201).await;
    let slip = c.upload("slip", "transfusion").await;
    c.post("transfusions", json!({"patient_id":p,"performed_on":"2020-01-05","facility":"Demo","transfused_group":"A+","pre_hb":7.5,"quantity":1,"unit":"units","reaction":"none","next_due_on":"2020-02-01","media_ids":[slip]}), 201).await;
    for i in 0..101 {
        sqlx::query("CREATE TEMP TABLE copy AS SELECT * FROM doctor_consultations WHERE id=?")
            .bind(key(&old))
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("UPDATE copy SET id=?1,status='completed',scheduled_on=?2,completed_on=?2")
            .bind(format!("00000000-0000-4000-8000-{i:012}"))
            .bind(format!("2025-{:02}-{:02}", 1 + i / 28, 1 + i % 28))
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO doctor_consultations SELECT * FROM copy")
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("DROP TABLE copy").execute(&db).await.unwrap();
    }
    let profile = c.get(&url, 200).await;
    let counts = &profile["counts"];
    let visits = profile["consultations"].as_array().unwrap();
    assert_eq!(
        (visits.len(), counts["consultations"].as_i64()),
        (100, Some(102))
    );
    // The newest 100, newest first; the old scheduled checkup is past the cut.
    assert_eq!(visits[0]["completed_on"], "2025-04-17");
    assert!(visits.iter().all(|v| v["status"] == "completed"));
    // Values that read every row stay right even when the list is cut.
    assert_eq!(profile["next_checkup"], "2020-01-06");
    assert_eq!(profile["last_hb"], 7.5);
    // The done transfusion books the next one.
    assert_eq!(counts["transfusions"], 2);
    assert_eq!(profile["next_due"], "2020-02-01");
    // Totals match what the full timeline and document lists hold.
    let timeline = c.get(&format!("{url}/timeline"), 200).await;
    let documents = c.get(&format!("{url}/documents"), 200).await;
    assert_eq!(
        counts["activity"].as_u64(),
        Some(timeline.as_array().unwrap().len() as u64)
    );
    assert_eq!(
        counts["documents"].as_u64(),
        Some(documents.as_array().unwrap().len() as u64)
    );
    assert!(timeline.as_array().unwrap().len() > 100);
    assert_eq!(profile["activity"].as_array().unwrap().len(), 100);
    assert!(documents
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["id"] == slip));
}

#[tokio::test]
async fn clinical_transfusions() {
    let (c, _dir, p, db) = Client::fixture().await;
    let url = format!("patients/{p}");
    let suggest = format!("{url}/transfusion-suggestion?performed_on=2024-02-29");
    assert!(c.get(&suggest, 200).await["next_due_on"].is_null());
    let plan = json!({"patient_id":p,"due_on":"2024-02-09"});
    let row = c.post("transfusions", plan.clone(), 201).await;
    c.post("transfusions", plan, 409).await;
    let path = format!("transfusions/{}/complete", key(&row));
    let mut v = json!({"performed_on":"2024-02-10","facility":"Demo","transfused_group":"B+","pre_hb":8,"quantity":1,"unit":"units","reaction":"mild","next_due_on":"2024-02-28"});
    c.send("POST", &path, v.clone(), rev(&row), 409).await;
    assert!(c.get(&url, 200).await["last_hb"].is_null());
    v["mismatch_reason"] = json!("Verified external record");
    v["quantity"] = json!(0);
    c.send("POST", &path, v.clone(), rev(&row), 400).await;
    v["quantity"] = json!(1);
    v["media_ids"] = json!([c.upload("slip", "transfusion").await]);
    c.send("POST", &path, v.clone(), "old", 412).await;
    let done = c.send("POST", &path, v.clone(), rev(&row), 200).await;
    assert_eq!(done["due_on"], "2024-02-09");
    assert_eq!(c.get(&suggest, 200).await["next_due_on"], "2024-03-19");
    let profile = c.get(&url, 200).await;
    assert_eq!(profile["next_due"], "2024-02-28");
    assert_eq!(profile["last_hb"], 8.0);
    let next = &profile["transfusions"][0];
    let path = format!("transfusions/{}/complete", key(next));
    v["performed_on"] = json!("2024-02-29");
    v["next_due_on"] = json!("2024-03-21");
    c.send("POST", &path, v.clone(), rev(next), 403).await;
    v["media_ids"] = json!([]);
    c.send("POST", &path, v, rev(next), 200).await;
    assert_eq!(c.get(&url, 200).await["next_due"], "2024-03-21");
    let pr = c
        .post(
            "outputs/transfusion-log",
            json!({"format":"a4","id":p,"from":"2024-02-29","to":"2024-02-29"}),
            200,
        )
        .await;
    assert_eq!(pr["sections"]["transfusions"].as_array().unwrap().len(), 1);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_logs WHERE module='transfusions' AND reason='completed'"
        )
        .fetch_one(&db)
        .await
        .unwrap(),
        2
    );
}
#[tokio::test]
async fn visits_and_followups() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let plan = json!({"patient_id":p,"scheduled_on":"2024-02-29","doctor":"Demo","facility":"Centre","purpose":"Test","status":"scheduled"});
    let row = c.post("consultations", plan, 201).await;
    let url = format!("patients/{p}");
    let path = format!("consultations/{}/status", key(&row));
    let missed = c
        .send(
            "POST",
            &path,
            json!({"status":"missed","reason":"Demo"}),
            rev(&row),
            200,
        )
        .await;
    let mut done = json!({"status":"completed","reason":"Demo","completed_on":"2024-03-01","weight_kg":20,"height_cm":110,"follow_up_on":"2024-03-01"});
    c.send("POST", &path, done.clone(), rev(&missed), 409).await;
    c.send(
        "POST",
        &path,
        json!({"status":"rescheduled","scheduled_on":"2024-03-01","reason":"Demo"}),
        rev(&missed),
        200,
    )
    .await;
    let row = &c.get(&url, 200).await["consultations"][0];
    let path = format!("consultations/{}/status", key(row));
    c.send("POST", &path, done.clone(), rev(row), 400).await;
    done["follow_up_on"] = json!("2024-04-01");
    done["media_ids"] = json!([c.upload("prescription", "consultation").await]);
    c.send("POST", &path, done.clone(), rev(row), 200).await;
    let profile = c.get(&url, 200).await;
    assert_eq!(profile["next_checkup"], "2024-04-01");
    let r = &profile["consultations"][0];
    assert_eq!(r["previous_id"], row["id"]);
    let path = format!("consultations/{}/status", key(r));
    c.send(
        "POST",
        &path,
        json!({"status":"completed","reason":"Demo","completed_on":"2024-04-02","height_cm":-1}),
        rev(r),
        400,
    )
    .await;
    c.send(
        "POST",
        &path,
        json!({"status":"completed","reason":"Demo","completed_on":"2024-04-02","height_cm":111}),
        rev(r),
        200,
    )
    .await;
    assert!(c.get(&url, 200).await["next_checkup"].is_null());
    let growth = c.get(&format!("{url}/growth"), 200).await;
    assert_eq!(growth[0]["date"], "2024-03-01");
    assert_eq!(growth[1]["height_cm"], 111.0);
}
#[tokio::test]
async fn lab_defaults_and_metric_lifecycle() {
    // Setup seeds the 008 defaults and then gives them sentence-case names. 008 is not replayed
    // here any more: after the rename its INSERT OR IGNORE would add the four old-name categories
    // back, and no path runs 008 after setup (the migration runs once, before any user exists).
    let (c, _dir, _, db) = Client::fixture().await;
    let panels = c.get("lab-test-types", 200).await;
    let names: Vec<_> = panels
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names.len(), 8);
    assert!(
        names.contains(&"Other")
            && names.contains(&"LFTs")
            && names.contains(&"RFTs")
            && !names.contains(&"LFT/RFT")
    );
    // A new clinic's default categories and readings are in sentence case, with "and" for "&".
    for name in [
        "Serum ferritin",
        "Calcium and endocrine",
        "Hb electrophoresis",
        "Viral screening",
    ] {
        assert!(names.contains(&name), "{name} in {names:?}");
    }
    assert!(
        names
            .iter()
            .all(|n| !n.contains('&') && *n != "Serum Ferritin"),
        "{names:?}"
    );
    let audited:i64=sqlx::query_scalar("SELECT COUNT(DISTINCT record_id) FROM audit_logs WHERE module='labs' AND action='CREATE' AND reason='initial defaults'").fetch_one(&db).await.unwrap();
    assert_eq!(audited, 30);
    let rows = c.get("lab-metrics?limit=100", 200).await;
    let metrics = rows.as_array().unwrap();
    assert_eq!(metrics.len(), 22);
    let hb = metrics.iter().find(|m| m["name"] == "Hb").unwrap();
    assert_eq!(hb["unit"], "g/dL");
    for name in [
        "Serum ferritin",
        "Total bilirubin",
        "Fasting blood sugar",
        "HCT / PCV",
    ] {
        assert!(metrics.iter().any(|m| m["name"] == name), "{name}");
    }
    let path = format!("lab-metrics/{}", key(hb));
    let changed = c
        .send(
            "PATCH",
            &path,
            json!({"name":"Hemoglobin","reason":"Synthetic test"}),
            rev(hb),
            200,
        )
        .await;
    c.send(
        "POST",
        &format!("{path}/retire"),
        json!({"reason":"Synthetic test"}),
        rev(&changed),
        200,
    )
    .await;
    c.get(&path, 404).await;
}
#[tokio::test]
async fn hybrid_labs_and_denials() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let cat = &c.get("lab-test-types", 200).await[0]["id"];
    let order = c
        .post(
            "lab-orders",
            json!({"patient_id":p,"test_type_id":cat,"due_on":"2024-01-02"}),
            201,
        )
        .await;
    let m = c
        .post(
            "lab-metrics",
            json!({"test_type_id":cat,"name":"Test","unit":"demo"}),
            201,
        )
        .await;
    let mut input = json!({"patient_id":p,"test_type_id":cat,"test_date":"2024-01-01","lab_name":"External","order_id":order["id"]});
    c.post("lab-reports", input.clone(), 400).await;
    input["media_ids"] = json!([c.upload("slip", "transfusion").await]);
    c.post("lab-reports", input.clone(), 403).await;
    let file = c.upload("lab_report", "report").await;
    input["media_ids"] = json!([file, c.upload("lab_report", "report").await]);
    let first = c.post("lab-reports", input.clone(), 201).await;
    assert_eq!(first["values"], json!([]));
    assert_eq!(first["media_ids"].as_array().unwrap().len(), 2);
    assert_eq!(c.get("lab-orders", 200).await[0]["report_id"], first["id"]);
    let path = format!("lab-reports/{}/values", key(&first));
    let mut reading = json!({"value":3,"metric_id":m["id"],"reference_low":1,"reference_high":2});
    c.send(
        "PUT",
        &path,
        json!({"reason":"demo","values":[reading]}),
        rev(&first),
        400,
    )
    .await;
    reading["reference_source"] = json!("Demo applicable interval");
    c.send(
        "PUT",
        &path,
        json!({"reason":"demo","values":[reading]}),
        rev(&first),
        200,
    )
    .await;
    let mut ids = vec![key(&first).to_owned()];
    input["order_id"] = Value::Null;
    for day in 2..=6 {
        input["test_date"] = json!(format!("2024-01-0{day}"));
        input["media_ids"] = json!([c.upload("lab_report", "report").await]);
        input["values"] = json!([{"metric_id":m["id"],"value":1}]);
        ids.push(key(&c.post("lab-reports", input.clone(), 201).await).to_owned())
    }
    let url = format!("patients/{p}/lab-comparison?report_ids=");
    for n in 1..=6 {
        let rows = c
            .get(
                &format!("{url}{}", ids[..n].join(",")),
                if (2..=5).contains(&n) { 200 } else { 400 },
            )
            .await;
        if n == 2 {
            assert_eq!(rows[0]["flag"], "high");
            assert!(rows[1]["flag"].is_null())
        }
    }
    c.get(&format!("{url}{},{}", ids[0], ids[0]), 400).await;
    c.get(
        &format!(
            "patients/{}/lab-comparison?report_ids={},{}",
            id(),
            ids[0],
            ids[1]
        ),
        400,
    )
    .await;
    let other = c
        .post(
            "lab-metrics",
            json!({"test_type_id":cat,"name":"Test","unit":"different"}),
            201,
        )
        .await;
    input["media_ids"] = json!([c.upload("lab_report", "report").await]);
    input["values"] = json!([{"metric_id":other["id"],"value":2}]);
    let incompatible = c.post("lab-reports", input, 201).await;
    c.get(&format!("{url}{},{}", ids[0], key(&incompatible)), 400)
        .await;
    let metric_path = format!("lab-metrics/{}", key(&m));
    let new_metric = c
        .send(
            "PATCH",
            &metric_path,
            json!({"unit":"updated","reason":"Version test"}),
            rev(&m),
            200,
        )
        .await;
    assert_ne!(m["id"], new_metric["id"]);
    c.get(&metric_path, 404).await;
    let original = c.get(&format!("{url}{},{}", ids[0], ids[1]), 200).await;
    assert_eq!(original[0]["unit"], "demo");
    assert_eq!(original[0]["flag"], "high");
    let restored = c
        .send(
            "PATCH",
            &format!("lab-metrics/{}", key(&new_metric)),
            json!({"unit":"demo","reason":"Revert unit"}),
            rev(&new_metric),
            200,
        )
        .await;
    assert_eq!(key(&restored), key(&m));
    assert_eq!(
        c.get(&format!("{url}{},{}", ids[0], ids[1]), 200).await,
        original
    );
    let user = c
        .post(
            "users",
            json!({"username":"restricted","password":"synthetic-1234","role":"manager"}),
            201,
        )
        .await;
    let mut grants = thalas::core::rbac::defaults(false);
    for module in ["labs", "transfusions", "consultations"] {
        grants.insert(module.into(), "none".into());
    }
    c.send(
        "PUT",
        &format!("users/{}/permissions", key(&user)),
        json!(grants),
        rev(&user),
        200,
    )
    .await;
    let token = c
        .post(
            "auth/login",
            json!({"username":"restricted","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    let limited = Client { token, ..c };
    for module in ["lab-reports", "transfusions", "consultations"] {
        limited.get(module, 403).await;
    }
    limited
        .get(&format!("media/{}", file.as_str().unwrap()), 403)
        .await;
    let profile = limited.get(&format!("patients/{p}"), 200).await;
    assert!(profile["reports"].is_null());
    assert_eq!(profile["documents"], json!([]));
}
#[tokio::test]
async fn clinical_corrections_and_retirement() {
    let (c, _dir, p, db) = Client::fixture().await;
    let plan = c
        .post(
            "transfusions",
            json!({"patient_id":p,"due_on":"2024-01-01"}),
            201,
        )
        .await;
    let path = format!("transfusions/{}", key(&plan));
    for bad in [
        json!({"due_on":"2024-02-29"}),
        json!({"due_on":"2023-02-29","reason":"invalid"}),
        json!({"assigned_donor_id":id(),"reason":"invalid"}),
    ] {
        c.send("PATCH", &path, bad, rev(&plan), 400).await;
    }
    let updated = c
        .send(
            "PATCH",
            &path,
            json!({"due_on":"2024-02-29","reason":"Provider change"}),
            rev(&plan),
            200,
        )
        .await;
    assert_eq!(updated["due_on"], "2024-02-29");
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_logs WHERE record_id=? AND action='UPDATE'"
        )
        .bind(key(&plan))
        .fetch_one(&db)
        .await
        .unwrap(),
        1
    );
    let visit=c.post("consultations",json!({"patient_id":p,"doctor":"Demo","facility":"Provider","purpose":"Demo","scheduled_on":"2024-02-10","status":"completed","completed_on":"2024-02-10","follow_up_on":"2024-02-20"}),201).await;
    c.send(
        "PATCH",
        &format!("consultations/{}", key(&visit)),
        json!({"weight_kg":21,"reason":"Corrected"}),
        rev(&visit),
        200,
    )
    .await;
    assert_eq!(
        c.get("consultations", 200).await.as_array().unwrap().len(),
        2
    );
    let category = c
        .post("lab-test-types", json!({"name":"Demo panel"}), 201)
        .await;
    let metric = c
        .post(
            "lab-metrics",
            json!({"name":"Demo reading","unit":"demo","test_type_id":category["id"]}),
            201,
        )
        .await;
    let path = format!("lab-test-types/{}/retire", key(&category));
    c.send("POST", &path, json!({"reason":"Demo"}), rev(&category), 409)
        .await;
    c.send(
        "POST",
        &format!("lab-metrics/{}/retire", key(&metric)),
        json!({"reason":"Demo"}),
        rev(&metric),
        200,
    )
    .await;
    c.send("POST", &path, json!({"reason":"Demo"}), rev(&category), 200)
        .await;
    c.get(&format!("lab-test-types/{}", key(&category)), 404)
        .await;
}

impl Client {
    async fn item(&self, name: &str, threshold: i32) -> Value {
        self.post(
            "medicines",
            json!({"name":name,"strength":"Demo","unit":"piece","low_threshold":threshold}),
            201,
        )
        .await
    }
    async fn receive(&self, m: &Value, expiry: i64, n: i32, source: &str) -> Value {
        self.post("stock-batches",json!({"medicine_id":key(m),"batch_no":id(),"received_on":"2023-01-01","expires_on":day(expiry),"received":n,"source":source}),201).await
    }
    async fn keyed(&self, path: &str, v: &Value, k: &str) -> (u16, Value) {
        let req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .method("POST")
            .header("host", "localhost")
            .header("authorization", format!("Bearer {}", self.token))
            .header("idempotency-key", k)
            .header("content-type", "application/json")
            .body(Body::from(v.to_string()))
            .unwrap();
        let r = self.router.clone().oneshot(req).await.unwrap();
        let status = r.status().as_u16();
        let body =
            serde_json::from_slice(&to_bytes(r.into_body(), 1000000).await.unwrap()).unwrap();
        (status, body)
    }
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
            &format!("users/{}/permissions", key(&u)),
            json!(matrix),
            rev(&u),
            200,
        )
        .await;
        let token = self
            .post(
                "auth/login",
                json!({"username":name,"password":"synthetic-only-123"}),
                200,
            )
            .await["token"]
            .as_str()
            .unwrap()
            .into();
        Client {
            router: self.router.clone(),
            setup: String::new(),
            token,
        }
    }
}
fn day(n: i64) -> String {
    (thalas::modules::registration::service::today() + chrono::Duration::days(n)).to_string()
}
fn issue(p: &str, b: &Value, n: i32) -> Value {
    json!({"patient_id":p,"batch_id":key(b),"issued_on":day(0),"quantity":n,"dosage":"External instructions","duration_days":2,"funding":"general"})
}
#[tokio::test]
async fn m4_catalog_expiry_and_thresholds() {
    let (c, _dir, p, db) = Client::fixture().await;
    c.post(
        "medicines",
        json!({"name":"A","strength":"NA","unit":"each","low_threshold":-1}),
        400,
    )
    .await;
    let m = c.item("Supply", 6).await;
    let path = format!("medicines/{}", key(&m));
    c.send(
        "PATCH",
        &path,
        json!({"low_threshold":1,"reason":"change"}),
        "stale",
        412,
    )
    .await;
    let expired = c.receive(&m, -1, 5, "purchased").await;
    let last = c.receive(&m, 0, 1, "purchased").await;
    let warn = c.receive(&m, 60, 2, "in_kind").await;
    let clear = c.receive(&m, 61, 3, "purchased").await;
    let row = &c.get("stock?low=true", 200).await[0];
    assert_eq!(row["remaining"], 6);
    assert_eq!(row["expired_ids"], json!([expired["id"]]));
    assert_eq!(row["expiring_ids"], json!([last["id"], warn["id"]]));
    assert_eq!(
        c.get("stock?expiring_days=0", 200).await[0]["expiring_ids"],
        json!([last["id"]])
    );
    c.post("issues", issue(&p, &expired, 1), 409).await;
    c.post("issues", issue(&p, &clear, 0), 400).await;
    c.post("issues", issue(&p, &warn, 1), 422).await;
    let mut v = issue(&p, &warn, 1);
    v["funding"] = json!("in_kind");
    c.post("issues", v, 201).await;
    c.send(
        "POST",
        &format!("{path}/retire"),
        json!({"reason":"demo"}),
        rev(&m),
        409,
    )
    .await;
    c.send(
        "PATCH",
        &path,
        json!({"unit":"changed","reason":"demo"}),
        rev(&m),
        409,
    )
    .await;
    c.send(
        "PATCH",
        &path,
        json!({"low_threshold":1,"reason":"demo"}),
        rev(&m),
        200,
    )
    .await;
    let v = issue(&p, &last, 1);
    let k = id();
    let (a, b) = tokio::join!(c.keyed("issues", &v, &k), c.keyed("issues", &v, &k));
    assert_eq!(a.0, 201);
    assert_eq!(a.1["data"], b.1["data"]);
    assert_eq!(c.keyed("issues", &issue(&p, &last, 2), &k).await.0, 409);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT remaining FROM medicine_stock_batches WHERE id=?")
            .bind(key(&last))
            .fetch_one(&db)
            .await
            .unwrap(),
        0
    );
    let unused = c.item("Unused", 0).await;
    c.send(
        "POST",
        &format!("medicines/{}/retire", key(&unused)),
        json!({"reason":"demo"}),
        rev(&unused),
        200,
    )
    .await;
    c.get(&format!("medicines/{}", key(&unused)), 404).await;
}
async fn final_unit(file: bool) {
    let (c, _dir, p, db) = Client::stock_fixture(file).await;
    let m = c.item("Final unit", 0).await;
    let b = c.receive(&m, 10, 1, "purchased").await;
    let v = issue(&p, &b, 1);
    let (k1, k2) = (id(), id());
    let (a, b) = tokio::join!(c.keyed("issues", &v, &k1), c.keyed("issues", &v, &k2));
    let mut codes = [a.0, b.0];
    codes.sort();
    assert_eq!(codes, [201, 409]);
    assert_eq!(c.get("issues", 200).await.as_array().unwrap().len(), 1);
    assert_eq!(c.get("stock", 200).await[0]["remaining"], 0);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_logs WHERE module='medicines' AND reason='medicine issued'"
        )
        .fetch_one(&db)
        .await
        .unwrap(),
        1
    );
    db.close().await;
}
#[tokio::test]
async fn m4_final_unit_memory() {
    final_unit(false).await
}
#[tokio::test]
async fn m4_final_unit_wal() {
    final_unit(true).await
}
#[tokio::test]
async fn m4_days_left_from_the_issue_rate() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let m = c.item("Rate", 1).await;
    let b = c.receive(&m, 120, 100, "purchased").await;
    assert!(c.get("stock", 200).await[0]["days_left"].is_null());
    c.post("issues", issue(&p, &b, 9), 201).await;
    // The rate is read from the first issue, over at least 7 days: 9 units in 7 days, so 91 left
    // lasts 70 days (well before the batch expires in 120).
    let row = &c.get("stock", 200).await[0];
    assert_eq!(row["remaining"], 91);
    assert_eq!(row["days_left"], 70);
    c.post("issues", issue(&p, &b, 91), 201).await;
    assert_eq!(c.get("stock", 200).await[0]["days_left"], 0);
}
/// Review loop 2 #6: a legacy issue with a garbled date does not become the medicine's first issue,
/// so its days left still shows; on Home it is left out of Follow up and counted.
#[tokio::test]
async fn garbled_issue_dates_are_counted_not_first() {
    let (c, _dir, p, db) = Client::fixture().await;
    let m = c.item("Rate", 1).await;
    let b = c.receive(&m, 120, 100, "purchased").await;
    c.post("issues", issue(&p, &b, 9), 201).await;
    let x = c.post("issues", issue(&p, &b, 9), 201).await;
    sqlx::query("UPDATE medicine_issuances SET issued_on='12/01/2025' WHERE id=?")
        .bind(key(&x))
        .execute(&db)
        .await
        .unwrap();
    assert!(c.get("stock", 200).await[0]["days_left"].is_number());
    let d = c
        .post(
            "medicines",
            json!({"name":"Deferasirox","strength":"500 mg","unit":"tablet","low_threshold":0}),
            201,
        )
        .await;
    let db2 = c.receive(&d, 400, 200, "purchased").await;
    let mut v = issue(&p, &db2, 30);
    v["duration_days"] = json!(30);
    let y = c.post("issues", v, 201).await;
    assert_eq!(c.get("home/follow-up", 200).await["left_out"], 0);
    sqlx::query("UPDATE medicine_issuances SET issued_on='31-12-2025' WHERE id=?")
        .bind(key(&y))
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(c.get("home/follow-up", 200).await["left_out"], 1);
}
#[tokio::test]
async fn m4_repeat_boundary_and_atomicity() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let m = c.item("Repeat", 1).await;
    let b = c.receive(&m, 61, 10, "purchased").await;
    for d in ["2023-11-30", "2023-12-01", "2023-12-31", "2024-01-01"] {
        let mut v = issue(&p, &b, 1);
        v["issued_on"] = json!(d);
        c.post("issues", v, 201).await;
    }
    let url = format!("patients/{p}/repeat");
    let mut items = c.get(&format!("{url}-preview?month=2024-01"), 200).await;
    assert_eq!(items.as_array().unwrap().len(), 2);
    items[1]["quantity"] = json!(6);
    c.post(&url, json!({"month":"2024-01","items":items}), 409)
        .await;
    assert_eq!(c.get("stock", 200).await[0]["remaining"], 6);
    assert_eq!(c.get("issues", 200).await.as_array().unwrap().len(), 4);
    items[1]["quantity"] = json!(2);
    let v = json!({"month":"2024-01","items":items});
    let k = id();
    let r = c.keyed(&url, &v, &k).await;
    assert_eq!(r.0, 200);
    assert_eq!(r.1["data"].as_array().unwrap().len(), 2);
    assert_eq!(c.keyed(&url, &v, &k).await.1["data"], r.1["data"]);
    assert_eq!(c.get("stock", 200).await[0]["remaining"], 3);
    items[0]["patient_id"] = json!(id());
    c.post(&url, json!({"month":"2024-01","items":items}), 400)
        .await;
    c.get(&format!("{url}-preview?month=2024-13"), 400).await;
}
/// Review loop 3 #3: a legacy issue with a garbled date ("31/12/2025" sorts ahead of "2026-…" as
/// text) is skipped by the usual medicines, which list the readable issue; with only garbled
/// issues the list is empty, not an error.
#[tokio::test]
async fn usual_medicines_skip_garbled_issue_dates() {
    let (c, _dir, p, db) = Client::fixture().await;
    let url = format!("patients/{p}/usual-medicines");
    let bad = c.item("Garbled", 1).await;
    let good = c.item("Readable", 1).await;
    let b1 = c.receive(&bad, 120, 20, "purchased").await;
    let b2 = c.receive(&good, 120, 20, "purchased").await;
    let x = c.post("issues", issue(&p, &b1, 2), 201).await;
    sqlx::query("UPDATE medicine_issuances SET issued_on='31/12/2025' WHERE id=?")
        .bind(key(&x))
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(c.get(&url, 200).await, json!([]));
    c.post("issues", issue(&p, &b2, 3), 201).await;
    let list = c.get(&url, 200).await;
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["medicine_id"], key(&good));
    assert_eq!(rows[0]["last_issued_on"], day(0));
}
#[tokio::test]
async fn m4_usual_medicines_prefill_and_issue_together() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let url = format!("patients/{p}/usual-medicines");
    assert_eq!(c.get(&url, 200).await, json!([]));
    let chelator = c.item("Chelator", 1).await;
    let folic = c.item("Folic", 1).await;
    let old = c.item("Stopped long ago", 1).await;
    let late = c.receive(&chelator, 200, 50, "purchased").await;
    let soon = c.receive(&chelator, 30, 5, "purchased").await;
    let gift = c.receive(&folic, 90, 20, "in_kind").await;
    let spent = c.receive(&old, 90, 10, "purchased").await;
    // An issue more than 90 days before the latest one is not "usual" any more.
    let mut v = issue(&p, &spent, 1);
    v["issued_on"] = json!(day(-120));
    c.post("issues", v, 201).await;
    let mut v = issue(&p, &late, 4);
    v["issued_on"] = json!(day(-40));
    v["dosage"] = json!("Old dose");
    c.post("issues", v, 201).await;
    let mut v = issue(&p, &late, 6);
    v["issued_on"] = json!(day(-10));
    v["dosage"] = json!("2 tablets daily");
    c.post("issues", v, 201).await;
    let mut v = issue(&p, &gift, 3);
    v["funding"] = json!("in_kind");
    v["issued_on"] = json!(day(-10));
    c.post("issues", v, 201).await;
    let usual = c.get(&url, 200).await;
    let rows = usual.as_array().unwrap();
    assert_eq!(rows.len(), 2, "{usual}");
    let chel = rows.iter().find(|x| x["name"] == "Chelator").unwrap();
    // The newest dose, with the batch that expires first and the stock across batches.
    assert_eq!(chel["dosage"], "2 tablets daily");
    assert_eq!(chel["quantity"], 6);
    assert_eq!(chel["last_issued_on"], day(-10));
    assert_eq!(chel["batch_id"], key(&soon));
    assert_eq!(chel["batch_remaining"], 5);
    assert_eq!(chel["remaining"], 50 - 10 + 5);
    assert_eq!(chel["funding"], "general");
    let fol = rows.iter().find(|x| x["name"] == "Folic").unwrap();
    assert_eq!(fol["funding"], "in_kind");
    assert_eq!(fol["batch_id"], key(&gift));
    // One line short of stock refuses the whole save.
    let line = |b: &Value, n: i32, funding: &str| {
        let mut v = issue(&p, b, n);
        v["funding"] = json!(funding);
        v
    };
    c.post(
        &url,
        json!({"items":[line(&late, 2, "general"), line(&soon, 6, "general")]}),
        409,
    )
    .await;
    assert_eq!(c.get("issues", 200).await.as_array().unwrap().len(), 4);
    // Lines must be for this child; an empty save is refused.
    c.post(&url, json!({"items":[]}), 400).await;
    let mut other = line(&late, 1, "general");
    other["patient_id"] = json!(id());
    c.post(&url, json!({"items":[other]}), 400).await;
    let body = json!({"items":[line(&soon, 5, "general"), line(&gift, 3, "in_kind")]});
    let k = id();
    let r = c.keyed(&url, &body, &k).await;
    assert_eq!(r.0, 200, "{}", r.1);
    assert_eq!(r.1["data"].as_array().unwrap().len(), 2);
    // A retry answers the first save and issues nothing more.
    assert_eq!(c.keyed(&url, &body, &k).await.1["data"], r.1["data"]);
    assert_eq!(c.get("issues", 200).await.as_array().unwrap().len(), 6);
    let after = c.get(&url, 200).await;
    let chel = after
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Chelator")
        .unwrap();
    // The short batch is used up, so the next prefill moves to the later one.
    assert_eq!(chel["batch_id"], key(&late));
    assert_eq!(chel["quantity"], 5);
    c.get(&format!("patients/{}/usual-medicines", id()), 404)
        .await;
}
fn payment(p: &str, account: &str) -> Value {
    // The fixture household is partly supported, so Zakat needs a reason (0.1.8).
    json!({"patient_id":p,"paid_on":"2024-02-29","kind":"stipend","fund":"zakat","amount_paisa":12345,"method":"cash","account_id":account,"recipient":"Demo recipient","zakat_reason":"Synthetic committee approval"})
}
#[tokio::test]
async fn m4_aid_posting_rollback_and_methods() {
    let (c, _dir, p, db) = Client::fixture().await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let bank = c
        .post("accounts", json!({"name":"Demo bank","kind":"bank"}), 201)
        .await;
    let cats = c.get("expense-categories", 200).await;
    let cat = cats
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["name"] == "Patient Support")
        .unwrap();
    let path = format!("expense-categories/{}", key(cat));
    let off = c
        .send(
            "PATCH",
            &path,
            json!({"zakat_allowed":false,"reason":"demo"}),
            rev(cat),
            200,
        )
        .await;
    c.post(
        "expense-categories",
        json!({"name":"Demo rent","classification":"administrative","zakat_allowed":true}),
        422,
    )
    .await;
    let mut v = payment(&p, key(cash));
    let receipt = c.upload("receipt", "aid").await;
    v["media_ids"] = json!([receipt]);
    c.post("aid", v.clone(), 422).await;
    assert_eq!(c.get("aid", 200).await, json!([]));
    assert_eq!(
        c.get(&format!("patients/{p}/documents"), 200).await,
        json!([])
    );
    let on = c
        .send(
            "PATCH",
            &path,
            json!({"zakat_allowed":true,"reason":"demo"}),
            rev(&off),
            200,
        )
        .await;
    let k = id();
    let (a, b) = tokio::join!(c.keyed("aid", &v, &k), c.keyed("aid", &v, &k));
    assert_eq!(a.0, 201);
    assert_eq!(a.1["data"], b.1["data"]);
    assert_eq!(a.1["data"]["voucher_no"], "EXP-2024-0001");
    assert_eq!(a.1["data"]["auto_post"], true);
    assert_eq!(
        c.get(&format!("patients/{p}/documents"), 200).await[0]["id"],
        receipt
    );
    let link:(String,String,i64,String,String,String)=sqlx::query_as("SELECT kind,fund,amount_paisa,account_id,category_id,payee FROM accounting_vouchers WHERE aid_id=?").bind(&k).fetch_one(&db).await.unwrap();
    assert_eq!(
        link,
        (
            "expense".into(),
            "zakat".into(),
            12345,
            key(cash).into(),
            key(cat).into(),
            "Demo recipient".into()
        )
    );
    c.send(
        "PATCH",
        &path,
        json!({"classification":"administrative","zakat_allowed":false,"reason":"demo"}),
        rev(&on),
        409,
    )
    .await;
    c.post("aid", v.clone(), 403).await;
    v["media_ids"] = json!([]);
    v["fund"] = json!("general");
    v["auto_post"] = json!(false);
    assert!(c.post("aid", v.clone(), 201).await["voucher_no"].is_null());
    v["auto_post"] = json!(true);
    v["account_id"] = bank["id"].clone();
    c.post("aid", v.clone(), 422).await;
    for method in ["bank_transfer", "jazzcash", "easypaisa"] {
        v["method"] = json!(method);
        c.post("aid", v.clone(), 201).await;
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM accounting_vouchers")
            .fetch_one(&db)
            .await
            .unwrap(),
        4
    );
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM accounting_vouchers v JOIN audit_logs a ON v.id=a.record_id AND a.module='accounting'").fetch_one(&db).await.unwrap(),4);
    assert!(sqlx::query("UPDATE accounting_vouchers SET amount_paisa=1")
        .execute(&db)
        .await
        .is_err());
    v["amount_paisa"] = json!(0);
    c.post("aid", v.clone(), 400).await;
    v["amount_paisa"] = json!(5);
    v["paid_on"] = json!(day(1));
    c.post("aid", v, 400).await;
    let pr = c
        .post(
            "outputs/patient-file",
            json!({"id":p,"format":"a4","from":"2024-03-01"}),
            200,
        )
        .await;
    assert_eq!(pr["sections"]["assistance"], json!([]));
    assert_eq!(pr["sections"]["documents"], json!([]));
}
#[tokio::test]
async fn m4_grants_and_projections() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let m = c.item("Demo", 0).await;
    let b = c.receive(&m, 2, 2, "purchased").await;
    let item = issue(&p, &b, 1);
    c.post("issues", item.clone(), 201).await;
    let writer = c.restricted(&[("accounting", "none")]).await;
    writer.get("accounts", 403).await;
    let mut v = payment(&p, key(&writer.get("payment-accounts", 200).await[0]));
    let file = writer.upload("aid_receipt", "aid").await;
    v["media_ids"] = json!([file]);
    let row = writer.post("aid", v.clone(), 201).await;
    assert!(row["voucher_no"].is_null());
    assert!(c.get("aid", 200).await[0]["voucher_no"].is_string());
    let limited = c
        .restricted(&[
            ("medicines", "none"),
            ("aid", "none"),
            ("donations", "none"),
            ("hr", "none"),
        ])
        .await;
    for route in [
        "payment-accounts",
        "stock",
        "medicines",
        "aid",
        "issues",
        "stock-batches",
    ] {
        limited.get(route, 403).await;
    }
    limited
        .get(&format!("media/{}", file.as_str().unwrap()), 403)
        .await;
    limited.post("issues", item.clone(), 403).await;
    limited.post("aid", v.clone(), 403).await;
    let r = limited.get(&format!("patients/{p}"), 200).await;
    assert!(r["assistance"].is_null() && r["issues"].is_null());
    assert_eq!(r["documents"], json!([]));
    let reader = c
        .restricted(&[("medicines", "view"), ("aid", "view")])
        .await;
    reader.get("stock", 200).await;
    reader.post("issues", item, 403).await;
    reader.post("aid", v, 403).await;
}
#[tokio::test]
async fn m4_replay_snapshots_and_filtered_lists() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let m = c.item("A demo", 2).await;
    c.item("B demo", 1).await;
    let k = id();
    let input = json!({"medicine_id":key(&m),"batch_no":"test","expires_on":day(1),"received_on":day(0),"received":3,"source":"purchased"});
    let (code, res) = c.keyed("stock-batches", &input, &k).await;
    assert_eq!(code, 201);
    let batch = &res["data"];
    let mut bad = issue(&p, batch, 1);
    bad["issued_on"] = json!(day(-1));
    c.post("issues", bad, 422).await;
    c.post("issues", issue(&p, batch, 1), 201).await;
    assert_eq!(c.keyed("stock-batches", &input, &k).await.1["data"], *batch);
    assert_eq!(
        c.get(&format!("stock-batches/{k}"), 200).await["remaining"],
        2
    );
    let req = Request::builder()
        .uri("/api/v1/medicines?sort=name&q=demo&limit=1")
        .header("host", "localhost")
        .header("authorization", format!("Bearer {}", c.token))
        .body(Body::empty())
        .unwrap();
    let response = c.router.clone().oneshot(req).await.unwrap();
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(body["data"][0]["name"], "A demo");
    let next = body["meta"]["next_cursor"].as_str().unwrap();
    assert_eq!(
        c.get(
            &format!("medicines?sort=name&q=demo&limit=1&cursor={next}"),
            200
        )
        .await[0]["name"],
        "B demo"
    );
    c.get(&format!("medicines?sort=name&q=other&cursor={next}"), 400)
        .await;
    c.get("issues?limit=101", 400).await;
    c.get("stock-batches?patient_id=wrong", 400).await;
    let unused = c
        .post("accounts", json!({"name":"Demo bank","kind":"bank"}), 201)
        .await;
    let path = format!("accounts/{}", key(&unused));
    let updated = c
        .send(
            "PATCH",
            &path,
            json!({"name":"Updated bank","reason":"demo"}),
            rev(&unused),
            200,
        )
        .await;
    c.send(
        "POST",
        &format!("{path}/retire"),
        json!({"reason":"demo"}),
        rev(&updated),
        200,
    )
    .await;
    c.get(&path, 404).await;
}
impl Client {
    async fn donor(&self, p: &str, g: &str) -> Value {
        let v = &self.get(&format!("patients/{p}"), 200).await["patient"]["village_id"];
        self.post("blood-donors",json!({"name":"Synthetic donor","village_id":v,"blood_group":g,"phone":"00000000000","gender":"male","dob":"1990-01-01","status":"eligible"}),201).await
    }
    async fn reserve(&self, key: &str, rev: &str, d: &str) -> u16 {
        let req = Request::builder()
            .uri(format!("/api/v1/demand/{key}/arrangement"))
            .method("POST")
            .header("host", "localhost")
            .header("if-match", rev)
            .header("authorization", format!("Bearer {}", self.token))
            .header("content-type", "application/json")
            .body(Body::from(
                json!({"arrangement_status":"donor_committed","assigned_donor_id":d}).to_string(),
            ))
            .unwrap();
        self.router
            .clone()
            .oneshot(req)
            .await
            .unwrap()
            .status()
            .as_u16()
    }
}
#[tokio::test]
async fn m5_cooldown_and_deferral() {
    let (c, _dir, p, _) = Client::fixture().await;
    let d = c.donor(&p, "A+").await;
    let plan = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(1)}), 201)
        .await;
    let url = format!("blood-donors/{}", key(&d));
    for n in [-90, -200, -89] {
        let mut gift = json!({"donor_id":key(&d),"donated_on":day(n)});
        if n == -89 {
            // One day after another donation: refused unless entered as an old record with a reason.
            c.post("blood-donations", gift.clone(), 409).await;
            gift["historical"] = json!(true);
            gift["reason"] = json!("Synthetic paper record");
        }
        c.post("blood-donations", gift, 201).await;
        let r = c.get(&url, 200).await;
        assert_eq!(r["ready"], n != -89);
        assert_eq!(r["next_eligible_date"], day(if n == -89 { 1 } else { 0 }));
    }
    assert_eq!(c.reserve(key(&plan), rev(&plan), key(&d)).await, 409);
    c.post(
        "blood-donations",
        json!({"donor_id":key(&d),"donated_on":day(1)}),
        400,
    )
    .await;
    let d = c.donor(&p, "A+").await;
    let url = format!("blood-donors/{}/status", key(&d));
    let off = c
        .send(
            "POST",
            &url,
            json!({"status":"temporarily_deferred","reason":"demo"}),
            rev(&d),
            200,
        )
        .await;
    assert_eq!(
        c.get("blood-donors?eligible_today=true", 200).await,
        json!([])
    );
    assert_eq!(c.reserve(key(&plan), rev(&plan), key(&d)).await, 409);
    c.send(
        "POST",
        &url,
        json!({"status":"eligible","reason":"manual clearance"}),
        rev(&off),
        200,
    )
    .await;
    assert_eq!(c.reserve(key(&plan), rev(&plan), key(&d)).await, 200);
    assert_eq!(c.get("demand", 200).await[0]["ready"], 1);
    let r = c.get(&format!("blood-donors/{}", key(&d)), 200).await;
    c.send(
        "POST",
        &url,
        json!({"status":"permanently_deferred","reason":"demo"}),
        rev(&r),
        200,
    )
    .await;
    assert_eq!(
        c.get("demand/A%2B/children", 200).await[0]["arrangement_status"],
        "pending"
    );
}
#[tokio::test]
async fn m5_wal_assignment_and_windows() {
    let (c, _dir, p, _db) = Client::stock_fixture(true).await;
    let d = c.donor(&p, "A+").await;
    let f = c.get(&format!("patients/{p}"), 200).await;
    let second=c.post("patients",json!({"patient":{"full_name":"Demo two","dob":"2018-05-01","gender":"female","blood_group":"A+","address":"Synthetic","village_id":d["village_id"],"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"id":f["patient"]["family_id"]},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":false,"financial_assistance":false},"media_ids":[]}),201).await;
    for (k, unit, n, days) in [
        (p.as_str(), "ml", 250., 7),
        (key(&second), "units", 1.2, 14),
    ] {
        c.post("transfusions",json!({"patient_id":k,"performed_on":day(-4),"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":n,"unit":unit,"reaction":"none","next_due_on":day(days)}),201).await;
    }
    let grid = c.get("demand", 200).await;
    assert_eq!(grid.as_array().unwrap().len(), 8);
    assert_eq!(grid[0]["remaining_bags"], 3);
    assert_eq!(grid[0]["day_8_to_14"], 1);
    assert_eq!(c.get("demand?window=7", 200).await[0]["gross_bags"], 1);
    assert_eq!(
        c.get("demand?supported_only=true", 200).await[0]["active"],
        1
    );
    assert_eq!(
        c.get(
            &format!("demand?window=custom&from={}&to={}", day(14), day(14)),
            200
        )
        .await[0]["gross_bags"],
        2
    );
    let rows = c.get("demand/A%2B/children", 200).await;
    assert_eq!(rows[0]["estimated"], true);
    let x = rows[0]["transfusion_id"].as_str().unwrap();
    let y = rows[1]["transfusion_id"].as_str().unwrap();
    let wrong = c.donor(&p, "B-").await;
    assert_eq!(c.reserve(x, rev(&rows[0]), key(&wrong)).await, 409);
    let (a, b) = tokio::join!(
        c.reserve(x, rev(&rows[0]), key(&d)),
        c.reserve(y, rev(&rows[1]), key(&d))
    );
    let mut codes = [a, b];
    codes.sort();
    assert_eq!(codes, [200, 409]);
    let rows = c.get("demand/A%2B/children", 200).await;
    let r = &rows[usize::from(a != 200)];
    let url = format!(
        "demand/{}/arrangement",
        r["transfusion_id"].as_str().unwrap()
    );
    let done = c
        .send(
            "POST",
            &url,
            json!({"arrangement_status":"blood_arranged"}),
            rev(r),
            200,
        )
        .await;
    c.send(
        "POST",
        &url,
        json!({"arrangement_status":"blood_arranged"}),
        rev(&done),
        409,
    )
    .await;
    assert_eq!(
        c.get("demand", 200).await[0]["remaining_bags"],
        3 - r["bags"].as_u64().unwrap()
    );
    assert_eq!(
        c.get("dashboard", 200).await["demand"],
        c.get("demand", 200).await
    );
    assert_eq!(
        c.post("outputs/weekly", json!({"format":"a4"}), 200).await["sections"][0]["rows"][0][3],
        "1"
    );
}
#[tokio::test]
async fn m5_alerts_reports_and_permissions() {
    let (c, _dir, p, db) = Client::fixture().await;
    let cat = &c.get("lab-test-types", 200).await[0]["id"];
    c.post(
        "lab-orders",
        json!({"patient_id":p,"test_type_id":cat,"due_on":day(7)}),
        201,
    )
    .await;
    c.post("consultations",json!({"patient_id":p,"scheduled_on":day(0),"doctor":"Demo","facility":"Centre","purpose":"Test","status":"scheduled"}),201).await;
    c.post(
        "transfusions",
        json!({"patient_id":p,"due_on":day(-1)}),
        201,
    )
    .await;
    let m = c.item("Stock", 5).await;
    c.receive(&m, 60, 1, "purchased").await;
    let alerts = c.get("alerts", 200).await;
    assert_eq!(alerts.as_array().unwrap().len(), 5);
    let summary = c.get("alerts/summary", 200).await;
    for (k, n) in [
        ("critical_count", 1),
        ("warning_count", 2),
        ("upcoming_count", 2),
        ("total_count", 5),
        ("medicine_stock", 2),
        ("lab_tests", 1),
        ("transfusions", 1),
        ("consultations", 1),
    ] {
        assert_eq!(summary[k], n)
    }
    sqlx::query("UPDATE patients SET deleted_at=updated_at WHERE id=?")
        .bind(&p)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(c.get("alerts/summary", 200).await["total_count"], 2);
    sqlx::query("UPDATE patients SET deleted_at=NULL WHERE id=?")
        .bind(&p)
        .execute(&db)
        .await
        .unwrap();
    for x in &alerts.as_array().unwrap()[..3] {
        c.send(
            "POST",
            "alerts/contact",
            json!({"source":x["source"],"notes":"Demo contact"}),
            rev(x),
            201,
        )
        .await;
        assert!(c
            .post(
                "outputs/reminder",
                json!({"id":x["source"]["id"],"format":"text"}),
                200
            )
            .await["text"]
            .is_string());
        c.send(
            "POST",
            "alerts/reschedule",
            json!({"source":x["source"],"due_on":day(2),"reason":"Demo"}),
            rev(x),
            200,
        )
        .await;
    }
    assert_eq!(
        c.get("alerts?bucket=next_7", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        c.get("alerts?queue=lab", 200).await[0]["contacts"][0]["notes"],
        "Demo contact"
    );
    for k in [
        "area",
        "blood-groups",
        "deserving-families",
        "monthly-transfusions",
        "monthly-checkups",
        "dispensed",
        "stock",
        "assistance",
    ] {
        c.get(&format!("reports/{k}"), 200).await;
    }
    let limited = c
        .restricted(&[
            ("demand", "none"),
            ("blood_donors", "none"),
            ("medicines", "none"),
            ("registration", "none"),
        ])
        .await;
    for url in [
        "reports/area",
        "alerts?queue=stock",
        "blood-donors",
        "demand",
    ] {
        limited.get(url, 403).await;
    }
    assert!(limited.get("dashboard", 200).await["active"].is_null());
    let url = format!("patients/{p}");
    let old = c.get(&url, 200).await;
    c.send(
        "POST",
        &format!("{url}/lifecycle"),
        json!({"lifecycle_status":"transferred","status_date":day(0),"status_note":"Moved"}),
        rev(&old["patient"]),
        200,
    )
    .await;
    assert_eq!(c.get("demand", 200).await[0]["active"], 0);
    assert_eq!(c.get("alerts", 200).await.as_array().unwrap().len(), 2);
    assert_eq!(c.get("alerts/summary", 200).await["total_count"], 2);
    assert_eq!(limited.get("alerts/summary", 200).await["total_count"], 0);
}

/// Today and the alerts list read names, registration numbers and stock figures as fields, not by
/// parsing the summary; the photo and the parent's phone need registration view.
#[tokio::test]
async fn m4_alert_rows_carry_readable_fields() {
    let (c, _dir, p, _db) = Client::fixture().await;
    c.post(
        "transfusions",
        json!({"patient_id":p,"due_on":day(-2)}),
        201,
    )
    .await;
    let m = c.item("Readable", 5).await;
    c.receive(&m, 30, 2, "purchased").await;
    let rows = c.get("alerts", 200).await;
    let child = by(&rows, "bucket", "overdue");
    let profile = c.get(&format!("patients/{p}"), 200).await;
    assert_eq!(child["name"], profile["patient"]["full_name"]);
    assert_eq!(child["reg_no"], profile["patient"]["reg_no"]);
    assert_eq!(child["label"], "Transfusion");
    assert_eq!(child["blood_group"], profile["patient"]["blood_group"]);
    assert!(child["place"].as_str().unwrap().contains(", "));
    assert!(!child["summary"].as_str().unwrap().contains(" / "));
    assert!(child["phone"].is_string());
    let batch = by(&rows, "bucket", "expiring");
    assert_eq!(batch["remaining"], 2);
    assert!(batch["batch_no"].is_string());
    assert_eq!(batch["name"], "Readable Demo");
    let low = by(&rows, "bucket", "low");
    assert_eq!(
        (low["remaining"].clone(), low["threshold"].clone()),
        (json!(2), json!(5))
    );
    assert_eq!(low["summary"], "Readable Demo: 2 left, low at 5");
    let preview = c.get("alerts/summary", 200).await["preview"].clone();
    let titles: Vec<&str> = preview
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["title"].as_str().unwrap())
        .collect();
    let reg = child["reg_no"].as_str().unwrap();
    assert!(titles
        .iter()
        .any(|t| t.contains(reg) && t.ends_with(", transfusion")));
    assert!(titles.contains(&"Readable Demo: 2 left"));
    // The bell's second line says what is due and when.
    let details: Vec<&str> = preview
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["detail"].as_str().unwrap())
        .collect();
    assert!(
        details.contains(&"Transfusion overdue 2 days"),
        "{details:?}"
    );
    assert!(details.contains(&"Low stock, low at 5"), "{details:?}");
    assert!(details
        .iter()
        .any(|d| d.starts_with("Expires in ") && d.ends_with(", 2 units left")));
    assert!(titles
        .iter()
        .any(|t| t.starts_with("Readable Demo, batch ") && t.contains(" expires ")));
    // Without registration view the identity fields stay empty; the rest is unchanged.
    let limited = c.restricted(&[("registration", "none")]).await;
    let rows = limited.get("alerts", 200).await;
    let child = by(&rows, "bucket", "overdue");
    assert!(child["phone"].is_null() && child["photo_id"].is_null());
    assert_eq!(child["reg_no"], reg);
}

fn by<'a>(rows: &'a Value, k: &str, v: &str) -> &'a Value {
    rows.as_array().unwrap().iter().find(|x| x[k] == v).unwrap()
}
#[tokio::test]
async fn m6_donation_retries_pledges_and_statements() {
    let (c, _dir, _, db) = Client::fixture().await;
    let d=c.post("financial-donors",json!({"name":"Test grant","kind":"monthly","pledge_paisa":10000,"pledge_start":"2024-01-31","pledge_end":"2024-02-29"}),201).await;
    let donor = key(&d);
    let cash = &c.get("payment-accounts", 200).await[0];
    let mut gift = json!({"donor_id":donor,"amount_paisa":12000,"fund":"zakat","method":"cash","received_on":"2024-02-29","account_id":key(cash)});
    let k = id();
    let (status, data) = c.keyed("donations", &gift, &k).await;
    assert_eq!(status, 201);
    assert_eq!(
        data["data"],
        c.keyed("donations", &gift, &k).await.1["data"]
    );
    assert_eq!(data["data"]["receipt_no"], "REC-2024-0001");
    gift["method"] = "in_kind".into();
    assert_eq!(c.keyed("donations", &gift, &k).await.0, 409);
    c.post("donations", gift.clone(), 400).await;
    gift["account_id"] = Value::Null;
    c.post("donations", gift, 201).await;
    let stmt = format!("financial-donors/{donor}/statement?year=2024");
    let r = c.get(&stmt, 200).await;
    assert_eq!(r["totals_by_fund"]["zakat"], 12000);
    assert_eq!(r["in_kind_paisa"], 12000);
    // January is due by February; the 29 February payment is counted in the checked month.
    assert_eq!(c.get("pledges/overdue?month=2024-02", 200).await, json!([]));
    let due = c.get("pledges/overdue?month=2024-04", 200).await;
    assert_eq!(due[0]["due_paisa"], 20000);
    assert_eq!(due[0]["paid_paisa"], 12000);
    let rows = c.get("vouchers", 200).await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    let v = by(&rows, "kind", "income");
    assert_eq!(
        by(
            &c.get("balances?as_of=2024-02-28", 200).await,
            "fund",
            "zakat"
        )["balance_paisa"],
        0
    );
    assert_eq!(
        by(&c.get("balances", 200).await, "fund", "zakat")["balance_paisa"],
        12000
    );
    assert_eq!(
        c.get("reports/income-expense?month=2024-02", 200).await["totals_paisa"]["Income"],
        12000
    );
    let path = format!("vouchers/{}/void", key(v));
    let limited = c.restricted(&[("hr", "none"), ("donations", "none")]).await;
    limited.get("donations", 403).await;
    limited.get("staff", 403).await;
    assert!(limited.get("dashboard", 200).await["finance_paisa"].is_null());
    assert!(limited.get("dashboard/money", 200).await["finance_paisa"].is_null());
    limited
        .send("POST", &path, json!({"reason":"test"}), rev(v), 403)
        .await;
    c.send("POST", &path, json!({"reason":"  "}), rev(v), 400)
        .await;
    for status in [200, 409] {
        c.send(
            "POST",
            &path,
            json!({"reason":"correction"}),
            rev(v),
            status,
        )
        .await;
    }
    assert_eq!(
        by(&c.get("balances", 200).await, "fund", "zakat")["balance_paisa"],
        0
    );
    assert!(c.get(&stmt, 200).await["totals_by_fund"]["zakat"].is_null());
    assert_eq!(
        c.get("pledges/overdue?month=2024-03", 200).await[0]["paid_paisa"],
        0
    );
    let text = c
        .post("outputs/receipt", json!({"format":"text","id":k}), 200)
        .await;
    assert!(text["text"]
        .as_str()
        .unwrap()
        .contains("Cancelled: Donation receipt"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM audit_logs WHERE action='VOID'")
            .fetch_one(&db)
            .await
            .unwrap(),
        1
    );
}
#[tokio::test]
async fn m6_expenses_categories_and_linked_aid() {
    let (c, _dir, p, db) = Client::fixture().await;
    let cats = c.get("expense-categories", 200).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let bill = c.upload("bill", "voucher").await;
    let mut input = json!({"posted_on":"2024-02-29","amount_paisa":345,"fund":"zakat","payee":"Demo","account_id":key(cash),"media_ids":[bill]});
    for name in ["Salaries", "Utilities", "Rent"] {
        let cat = by(&cats, "name", name);
        input["category_id"] = cat["id"].clone();
        c.post("vouchers", input.clone(), 422).await;
        c.send(
            "PATCH",
            &format!("expense-categories/{}", key(cat)),
            json!({"classification":"patient","zakat_allowed":true,"reason":"test"}),
            rev(cat),
            422,
        )
        .await;
    }
    input["category_id"] = by(&cats, "name", "Patient Support")["id"].clone();
    let expense = c.post("vouchers", input.clone(), 201).await;
    assert_eq!(expense["media_ids"][0], bill);
    c.post("vouchers", input, 403).await;
    let aid = c.post("aid", payment(&p, key(cash)), 201).await;
    let rows = c.get("vouchers", 200).await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    let linked = by(&rows, "aid_id", key(&aid));
    assert_ne!(expense["voucher_no"], linked["voucher_no"]);
    let path = "reports/utilization?month=2024-02";
    assert_eq!(c.get(path, 200).await["totals_paisa"]["Expense"], 12690);
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(linked)),
        json!({"reason":"duplicate"}),
        rev(linked),
        200,
    )
    .await;
    assert_eq!(c.get(path, 200).await["totals_paisa"]["Expense"], 345);
    assert_eq!(c.get("aid", 200).await[0]["voided"], true);
    assert_eq!(
        c.get("reports/assistance?month=2024-02", 200).await["rows"],
        json!([])
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT last_number FROM code_counters WHERE prefix='EXP' AND year=2024"
        )
        .fetch_one(&db)
        .await
        .unwrap(),
        2
    );
}
#[tokio::test]
async fn cash_book_entry_prints_as_a_voucher_and_shows_its_cancellation() {
    let (c, _dir, _, _db) = Client::fixture().await;
    let cats = c.get("expense-categories", 200).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let input = json!({"posted_on":"2024-02-29","amount_paisa":120000,"fund":"general","payee":"Kotli Printers","notes":"  Registration slips  ","account_id":key(cash),"category_id":by(&cats, "name", "Rent")["id"],"media_ids":[]});
    let v = c.post("vouchers", input, 201).await;
    let print = |id: Value, format: &'static str, status| {
        let c = &c;
        async move {
            c.post("outputs/voucher", json!({"id":id,"format":format}), status)
                .await
        }
    };
    let a4 = print(v["id"].clone(), "a4", 200).await;
    // A voucher prints as a labelled list with signature lines, not a one-row table.
    assert_eq!(a4["title"], "Payment voucher");
    assert_eq!(a4["sections"], json!([]));
    let fact = |label: &str| {
        a4["facts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["label"] == label)
            .map(|f| f["value"].as_str().unwrap().to_string())
            .unwrap_or_default()
    };
    let number = fact("Voucher number");
    assert!(number.starts_with("EXP-"), "{number}");
    assert!(!number.contains("  "), "{number}");
    assert_eq!(fact("Date"), "29 Feb 2024");
    assert_eq!(fact("Paid to"), "Kotli Printers");
    assert_eq!(fact("Kind of spending"), "Rent");
    assert_eq!(fact("Fund"), "General");
    assert_eq!(fact("Amount"), "PKR 1,200.00");
    assert_eq!(
        fact("Amount in words"),
        "Rupees one thousand two hundred only"
    );
    assert_eq!(fact("Notes"), "Registration slips");
    assert_eq!(
        a4["signatures"],
        json!(["Prepared by", "Approved by", "Received by"])
    );
    assert_eq!(
        a4["file_parts"],
        json!(["Payment voucher", number, "2024-02-29"])
    );
    // Invalid: no id, unknown id, text format.
    c.post("outputs/voucher", json!({"format":"a4"}), 400).await;
    print(json!("missing"), "a4", 404).await;
    print(v["id"].clone(), "text", 404).await;
    // Denied without the accounting grant.
    let other = c.restricted(&[("accounting", "none")]).await;
    other
        .post("outputs/voucher", json!({"id":v["id"],"format":"a4"}), 403)
        .await;
    // A cancelled entry still prints, marked cancelled with its reason.
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(&v)),
        json!({"reason":"Entered twice"}),
        rev(&v),
        200,
    )
    .await;
    let again = print(v["id"].clone(), "a4", 200).await;
    assert_eq!(again["title"], "Payment voucher, cancelled");
    assert!(again["notes"]
        .as_array()
        .unwrap()
        .contains(&json!("Cancelled: Entered twice")));
}
#[tokio::test]
async fn m6_attendance_and_payroll_rollback() {
    let (c, _dir, _, db) = Client::fixture().await;
    let m=c.post("staff",json!({"name":"Demo staff","phone":"000","cnic":"0000000000000","designation":"Demo","address":"Test","joined_on":"2024-02-01","base_paisa":100000,"status":"active"}),201).await;
    assert_eq!(m["staff_code"], "STF-0001");
    let other=c.post("staff",json!({"name":"Former staff","phone":"000","cnic":"0000000000001","designation":"Demo","address":"Test","joined_on":"2023-02-01","base_paisa":100000,"status":"resigned"}),201).await;
    assert_eq!(other["staff_code"], "STF-0002");
    let audit = c.get("audit-logs?q=STF-0001", 200).await;
    assert_eq!(audit[0]["record_label"], "Demo staff (STF-0001)");
    assert!(audit[0]["actor_label"]
        .as_str()
        .unwrap()
        .contains("Super Admin"));
    let mut mark = json!({"staff_id":key(&m),"work_date":"2024-02-29","status":"present"});
    let mut bad = mark.clone();
    bad["work_date"] = "2024-03-01".into();
    c.send(
        "PUT",
        "attendance",
        json!({"month":"2024-02","entries":[mark,bad]}),
        "",
        400,
    )
    .await;
    assert_eq!(c.get("attendance?month=2024-02", 200).await, json!([]));
    for status in ["present", "half_day"] {
        mark["status"] = status.into();
        c.send(
            "PUT",
            "attendance",
            json!({"month":"2024-02","entries":[mark]}),
            "",
            200,
        )
        .await;
    }
    let rows = c.get("attendance?month=2024-02", 200).await;
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["status"], "half_day");
    let cash = &c.get("payment-accounts", 200).await[0];
    let payload = json!({"month":"2024-02","account_id":key(cash)});
    let run = c.post("payroll-runs", payload.clone(), 201).await;
    c.post("payroll-runs", payload, 409).await;
    let path = format!("payroll-runs/{}", key(&run));
    let approve = format!("{path}/approve");
    c.send(
        "PATCH",
        &format!("staff/{}", key(&m)),
        json!({"base_paisa":12345,"reason":"raise"}),
        rev(&m),
        200,
    )
    .await;
    let item = &c.get(&format!("{path}/items"), 200).await[0];
    let url = format!("payroll-items/{}", key(item));
    let mut change = json!({"allowance_paisa":200,"advance_paisa":100,"deduction_paisa":300000});
    c.send("PATCH", &url, change.clone(), rev(item), 400).await;
    change["deduction_paisa"] = 500.into();
    let row = c.send("PATCH", &url, change.clone(), rev(item), 200).await;
    assert_eq!(row["net_paisa"], 99600);
    let yes = json!({"confirmation":true});
    c.send("POST", &approve, yes.clone(), rev(&run), 412).await;
    let draft = c.get(&path, 200).await;
    sqlx::query("CREATE TRIGGER stop_post BEFORE INSERT ON accounting_vouchers BEGIN SELECT RAISE(ABORT,'test'); END").execute(&db).await.unwrap();
    c.send("POST", &approve, yes.clone(), rev(&draft), 500)
        .await;
    assert_eq!(c.get(&path, 200).await, draft);
    sqlx::query("DROP TRIGGER stop_post")
        .execute(&db)
        .await
        .unwrap();
    let posted = c
        .send("POST", &approve, yes.clone(), rev(&draft), 200)
        .await;
    c.send("POST", &approve, yes, rev(&posted), 409).await;
    c.send("PATCH", &url, change, rev(&row), 409).await;
    let voucher = &c.get("vouchers", 200).await[0];
    assert_eq!(voucher["amount_paisa"], 99600);
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(voucher)),
        json!({"reason":"Linked payroll"}),
        rev(voucher),
        409,
    )
    .await;
    assert!(c.get("vouchers", 200).await[0]["void_reason"].is_null());
    assert_eq!(voucher["fund"], "general");
    assert_eq!(voucher["category"], "Salaries");
    assert_eq!(
        c.post(
            "outputs/salary-slip",
            json!({"id":key(&row),"format":"a4"}),
            200
        )
        .await["sections"][0]["totals_paisa"]["Net pay"],
        99600
    );
}

#[tokio::test]
async fn m6_wal_concurrent_receipt_bank_fund_filters_and_permissions() {
    let (c, _dir, _, _db) = Client::stock_fixture(true).await;
    let bank = c
        .post("accounts", json!({"kind":"bank","name":"Test bank"}), 201)
        .await;
    let d = c
        .post(
            "financial-donors",
            json!({"kind":"one_time","name":"Synthetic","pledge_paisa":0}),
            201,
        )
        .await;
    let donor_only = c
        .restricted(&[("accounting", "none"), ("hr", "view"), ("profile", "none")])
        .await;
    let mut gift = json!({"donor_id":key(&d),"fund":"sadaqah","amount_paisa":190095,"account_id":key(&bank),"method":"cash","received_on":"2024-12-31"});
    donor_only.post("donations", gift.clone(), 422).await;
    gift["method"] = "bank_transfer".into();
    let k = id();
    let (a, b) = tokio::join!(
        donor_only.keyed("donations", &gift, &k),
        donor_only.keyed("donations", &gift, &k)
    );
    assert_eq!(a.0, 201);
    assert_eq!(b.0, 201);
    assert_eq!(a.1["data"], b.1["data"]);
    assert_ne!(a.1["meta"]["request_id"], b.1["meta"]["request_id"]);
    donor_only.get("reports/ledger", 403).await;
    donor_only.get("balances", 403).await;
    donor_only
        .send(
            "PUT",
            "attendance",
            json!({"month":"2024-12","entries":[]}),
            "",
            403,
        )
        .await;
    assert_eq!(c.get("vouchers", 200).await.as_array().unwrap().len(), 1);
    let cats = c.get("expense-categories", 200).await;
    let cat = by(&cats, "name", "Rent");
    let input = json!({"posted_on":"2024-12-31","amount_paisa":100,"fund":"sadaqah","payee":"Test","account_id":key(&bank),"category_id":key(cat)});
    let v = c.post("vouchers", input, 201).await;
    let balances = c.get("balances?as_of=2024-12-31", 200).await;
    for row in balances.as_array().unwrap() {
        assert_eq!(
            row["balance_paisa"],
            if row["account_id"] == key(&bank) && row["fund"] == "sadaqah" {
                189995
            } else {
                0
            }
        );
    }
    let base = format!("month=2024-12&account_id={}&fund=sadaqah", key(&bank));
    let ledger = c.get(&format!("reports/ledger?{base}"), 200).await;
    assert_eq!(ledger["totals_paisa"]["Net"], 189995);
    assert_eq!(
        c.get(
            &format!("reports/categories?{base}&category_id={}", key(cat)),
            200
        )
        .await["rows"][0],
        json!(["Rent", "sadaqah", "1.00"])
    );
    assert_eq!(
        c.get("reports/ledger?month=2025-01", 200).await["rows"],
        json!([])
    );
    c.get("reports/ledger?fund=unknown", 400).await;
    c.get("balances?as_of=2025-02-29", 400).await;
    let url = format!("vouchers/{}/void", key(&v));
    let r = json!({"reason":"test"});
    let (x, y) = tokio::join!(c.send("POST", &url, r.clone(), rev(&v), 200), async {
        c.get("accounts", 200).await
    });
    assert_eq!(x["voucher_id"], key(&v));
    assert!(y.is_array());
    assert_eq!(
        c.get(&format!("reports/ledger?{base}"), 200).await["totals_paisa"]["Net"],
        190095
    );
}

#[tokio::test]
async fn m7_recovery_cross_key_tamper_journal_and_revoke() {
    use std::{fs, sync::Arc};
    use thalas::core::backup::{self, archive, Config, Runtime};
    let (c, dir, p, pool) = Client::stock_fixture(true).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let mut v = payment(&p, key(cash));
    v["media_ids"] = json!([c.upload("receipt", "aid").await]);
    c.post("aid", v, 201).await;
    let root = dir.path().join("live");
    fs::create_dir(&root).unwrap();
    let ctx = Config {
        root: root.clone(),
        db_key: "ab".repeat(32),
        recovery: rand::random(),
    };
    // The hidden system user (migration 003) owns seed data; media belongs to the signed-in admin.
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE active=1 LIMIT 1")
        .fetch_one(&pool)
        .await
        .unwrap();
    fs::create_dir(root.join("media")).unwrap();
    backup::journal_move(dir.path().join(&actor), root.join("media").join(&actor))
        .await
        .unwrap();
    let path = dir.path().join("drive/manual.thalas");
    archive::create(&pool, &ctx, path.clone()).await.unwrap();
    let mut bad = fs::read(&path).unwrap();
    assert!(!bad.windows(9).any(|x| x == b"synthetic"));
    assert!(archive::stage(path.clone(), rand::random(), &ctx)
        .await
        .is_err());
    let last = bad.len() - 1;
    bad[last] ^= 1;
    let damaged = path.with_extension("bad");
    fs::write(&damaged, &bad).unwrap();
    assert!(archive::stage(damaged, ctx.recovery, &ctx).await.is_err());
    let dep = &archive::dependencies(&path, &ctx.recovery).unwrap()[0];
    let saved = dep.with_extension("away");
    backup::journal_move(dep, &saved).await.unwrap();
    assert!(archive::stage(path.clone(), ctx.recovery, &ctx)
        .await
        .is_err());
    backup::journal_move(saved, dep).await.unwrap();
    let dest = tempfile::tempdir().unwrap();
    let ctx = Config {
        db_key: "ce".repeat(32),
        root: dest.path().into(),
        ..ctx
    };
    let dbpath = ctx.root.join("clinic.db");
    let copy = archive::stage(path.clone(), ctx.recovery, &ctx)
        .await
        .unwrap();
    backup::journal_move(copy.path().join("clinic.db"), &dbpath)
        .await
        .unwrap();
    backup::journal_move(copy.path().join("media"), ctx.root.join("media"))
        .await
        .unwrap();
    let db = db::open(&dbpath, &ctx.db_key).await.unwrap();
    let mut app = App::new(
        db.clone(),
        LocalFsStorage::new(ctx.root.join("media"), &ctx.db_key).unwrap(),
    );
    app.backup = Arc::new(Runtime::configured(ctx.clone(), Default::default(), None));
    let token = app.backup.pick(&actor, "usb", dest.path().into());
    assert!(app.backup.consume(&actor, "usb", &token).is_ok());
    assert!(app.backup.consume(&actor, "usb", &token).is_err());
    let mut client = Client {
        setup: app.setup.clone(),
        router: thalas::router(app.clone(), "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    client.token = client
        .post(
            "auth/login",
            json!({"username":"staff","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    client
        .post("backup/recovery", json!({"password":"incorrect"}), 401)
        .await;
    // Evaluation mode reports active but has no installed Standard licence.
    let denied = app.backup.pick(&actor, "restore", path.clone());
    client.post("restores/verify", json!({
        "selection_token":denied, "recovery_key":hex::encode(ctx.recovery), "import_review":true
    }), 403).await;
    let pick = app.backup.pick(&actor, "restore", path);
    let j = client
        .post(
            "restores/verify",
            json!({"selection_token":pick,"recovery_key":hex::encode(ctx.recovery)}),
            202,
        )
        .await;
    let k = key(&j);
    let mut row = Value::Null;
    for _ in 0..120 {
        row = client.get(&format!("backups/{k}"), 200).await;
        if row["status"] == "verified" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert_eq!(row["status"], "verified");
    client
        .post("districts", json!({"name":"After snapshot"}), 201)
        .await;
    let apply = format!("restores/{k}/apply");
    client
        .send(
            "POST",
            &apply,
            json!({"confirmation":false}),
            rev(&row),
            400,
        )
        .await;
    client
        .send("POST", &apply, json!({"confirmation":true}), rev(&row), 202)
        .await;
    client.get("auth/me", 503).await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM backup_logs WHERE operation='safety' AND status='verified'"
        )
        .fetch_one(&db)
        .await
        .unwrap(),
        1
    );
    db::close(db).await;
    backup::recover(&ctx).await.unwrap();
    assert_eq!(db::inspect(&dbpath, &ctx.db_key).await.unwrap().len(), 1);
    let db = db::open(&dbpath, &ctx.db_key).await.unwrap();
    for query in [
        "SELECT count(*) FROM sessions WHERE revoked_at IS NULL",
        "SELECT count(*) FROM districts WHERE name='After snapshot'",
    ] {
        assert_eq!(
            sqlx::query_scalar::<_, i64>(query)
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        )
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM audit_logs WHERE action='RESTORE'")
            .fetch_one(&db)
            .await
            .unwrap(),
        1
    );
    db::close(db).await;
    let journal = ctx.root.join("restore-journal");
    fs::create_dir(&journal).unwrap();
    backup::journal_move(&dbpath, journal.join("clinic.db"))
        .await
        .unwrap();
    fs::write(&dbpath, b"broken").unwrap();
    backup::recover(&ctx).await.unwrap();
    db::inspect(&dbpath, &ctx.db_key).await.unwrap();
}
#[tokio::test]
async fn m7_consent_and_denied_actions() {
    let (c, _dir, _, _) = Client::fixture().await;
    let limited = c.restricted(&[("administration", "edit")]).await;
    for path in ["backups", "license/activation", "support/diagnostics"] {
        limited.get(path, 403).await;
    }
    c.get("support/diagnostics", 403).await;
    let r=c.post("support/sessions",json!({"consent_ref":"synthetic","operator":"tester","scope":"diagnostics","expires_at":(chrono::Utc::now()+chrono::Duration::minutes(5)).to_rfc3339()}),200).await;
    let info = c.get("support/diagnostics", 200).await;
    assert!(info["health"].is_string());
    assert!(info["users"].is_null());
    c.post(
        &format!("support/sessions/{}/end", key(&r)),
        json!({"reason":"done"}),
        200,
    )
    .await;
    c.get("support/diagnostics", 403).await;
}

#[tokio::test]
async fn transfers_preserve_funds() {
    let (c, _dir, _, db) = Client::fixture().await;
    let bank = c
        .post(
            "accounts",
            json!({"kind":"bank","name":"Transfer bank"}),
            201,
        )
        .await;
    let cash = &c
        .get("payment-accounts", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["kind"] == "cash_in_hand")
        .unwrap()
        .clone();
    let d = c
        .post(
            "financial-donors",
            json!({"kind":"one_time","name":"Synthetic","pledge_paisa":0}),
            201,
        )
        .await;
    c.post("donations",json!({"donor_id":key(&d),"fund":"general","amount_paisa":5000,"account_id":key(cash),"method":"cash","received_on":"2024-02-29"}),201).await;
    let path = "accounting/transfers";
    let mut body = json!({"transfer_date":"2024-02-29","from_account_id":key(cash),"to_account_id":key(&bank),"fund_type":"general","amount_pkr":"30.01"});
    let before = c.get("balances", 200).await;
    let limited = c.restricted(&[("accounting", "none")]).await;
    limited.post(path, body.clone(), 403).await;
    let row = c.post(path, body.clone(), 201).await;
    c.post(path, body.clone(), 422).await;
    body["to_account_id"] = key(cash).into();
    c.post(path, body, 400).await;
    let balances = c.get("balances", 200).await;
    let amounts: Vec<i64> = balances
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|b| b["balance_paisa"].as_i64())
        .collect();
    assert!(amounts.contains(&3001) && amounts.contains(&1999));
    assert_eq!(amounts.iter().sum::<i64>(), 5000);
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(&row)),
        json!({"reason":"Correction"}),
        rev(&row),
        200,
    )
    .await;
    assert_eq!(before, c.get("balances", 200).await);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM audit_logs WHERE record_id=?")
            .bind(key(&row))
            .fetch_one(&db)
            .await
            .unwrap(),
        2
    );
}

static STATEMENTS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static DONATION_STATEMENTS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static ALERT_STATEMENTS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
unsafe extern "C" fn count_statement(
    _: std::os::raw::c_uint,
    counter: *mut std::os::raw::c_void,
    _: *mut std::os::raw::c_void,
    _: *mut std::os::raw::c_void,
) -> std::os::raw::c_int {
    // SAFETY: `counter` is the &'static AtomicUsize handed to count_statements.
    let counter = unsafe { &*(counter as *const std::sync::atomic::AtomicUsize) };
    counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    0
}
/// Counts every SQL statement the single in-memory connection starts, on `counter` (one
/// counter per test, since tests run side by side).
async fn count_statements(db: &sqlx::SqlitePool) {
    count_statements_on(db, &STATEMENTS).await
}
async fn count_statements_on(
    db: &sqlx::SqlitePool,
    counter: &'static std::sync::atomic::AtomicUsize,
) {
    let mut conn = db.acquire().await.unwrap();
    let mut handle = conn.lock_handle().await.unwrap();
    // SAFETY: the handle is locked for the duration of the call; the callback only
    // touches an atomic counter that lives for the whole program and never the connection.
    unsafe {
        libsqlite3_sys::sqlite3_trace_v2(
            handle.as_raw_handle().as_ptr(),
            libsqlite3_sys::SQLITE_TRACE_STMT as std::os::raw::c_uint,
            Some(count_statement),
            counter as *const std::sync::atomic::AtomicUsize as *mut std::os::raw::c_void,
        );
    }
}
fn statements() -> usize {
    STATEMENTS.load(std::sync::atomic::Ordering::SeqCst)
}

#[tokio::test]
async fn ten_thousand_rows_page_without_duplicate_dates_or_cross_filter_replay() {
    let (c, _dir, patient, db) = Client::fixture().await;
    let actor: String = sqlx::query_scalar("SELECT created_by FROM patients WHERE id=?")
        .bind(&patient)
        .fetch_one(&db)
        .await
        .unwrap();
    let seed = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000)";
    sqlx::query(sqlx::AssertSqlSafe(format!("{seed} INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,arrangement_status,performed_on,facility,transfused_group,quantity,unit)
        SELECT printf('00000000-0000-4000-8000-%012d',i),'2024-01-01','2024-01-01',?1,?2,'pending','2024-01-01','Synthetic','A+',1,'units' FROM n")))
        .bind(&actor).bind(&patient).execute(&db).await.unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!("{seed} INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,fund,amount_paisa)
        SELECT printf('00000001-0000-4000-8000-%012d',i),'2024-01-01','2024-01-01',?1,printf('TEST-%d',i),'2024-01-01','noncash','general',100 FROM n")))
        .bind(&actor).execute(&db).await.unwrap();
    // Boundary rows: event dates either side of a three-day window and on both edges,
    // with creation stamps that tie in pairs so the id decides inside each pair.
    let edge = |i: u32| format!("00000002-0000-4000-8000-{i:012}");
    for i in 1..=200u32 {
        let on = ["2023-12-31", "2024-01-02", "2024-01-03", "2024-01-04"][(i % 4) as usize];
        sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,arrangement_status,performed_on,facility,transfused_group,quantity,unit) VALUES(?1,?2,?2,?3,?4,'pending',?5,'Synthetic','A+',1,'units')")
            .bind(edge(i)).bind(format!("2023-12-{:02}", 1 + i / 20)).bind(&actor).bind(&patient).bind(on)
            .execute(&db).await.unwrap();
    }
    count_statements(&db).await;
    for (index, path) in [
        "transfusions?from=2024-01-01&to=2024-01-01",
        "vouchers?sort=date&fund=general",
    ]
    .iter()
    .enumerate()
    {
        let start = std::time::Instant::now();
        let before = statements();
        let mut cursor = String::new();
        for offset in [0, 100] {
            let (code, body) = c.envelope(&format!("{path}&limit=100{cursor}")).await;
            assert_eq!(code, 200);
            let rows = body["data"].as_array().unwrap();
            assert_eq!(rows.len(), 100);
            for (i, row) in rows.iter().enumerate() {
                assert_eq!(
                    key(row),
                    format!("{index:08}-0000-4000-8000-{:012}", offset + i + 1)
                );
            }
            cursor = format!("&cursor={}", body["meta"]["next_cursor"].as_str().unwrap());
        }
        eprintln!(
            "10k {path}: first two 100-row pages {:?}, {} SQL statements",
            start.elapsed(),
            statements() - before
        );
        assert!(start.elapsed().as_secs() < 15);
        if index == 1 {
            c.get(
                &format!("vouchers?sort=date&fund=zakat&limit=100{cursor}"),
                400,
            )
            .await;
        }
    }

    // Walk every page of the window while rows arrive and leave between pages.
    let window = "2024-01-01' AND '2024-01-03";
    let path = format!("transfusions?patient_id={patient}&from=2024-01-01&to=2024-01-03&limit=100");
    let late = |i: u32| format!("00000003-0000-4000-8000-{i:012}");
    let (mut seen, mut passed, mut unseen_removed) = (Vec::<String>::new(), Vec::new(), Vec::new());
    let mut cursor = String::new();
    let (mut pages, mut request_time) = (0, std::time::Duration::ZERO);
    let before = statements();
    loop {
        let started = std::time::Instant::now();
        let url = format!("{path}{cursor}");
        let fetch = c.envelope(&url);
        let write = async {
            if pages != 30 {
                return;
            }
            // Sorting before the cursor position (latest date): already passed, never returned.
            for i in 1..=5u32 {
                sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,arrangement_status,performed_on,facility,transfused_group,quantity,unit) VALUES(?1,'2025-01-01','2025-01-01',?2,?3,'pending','2024-01-03','Synthetic','A+',1,'units')")
                    .bind(late(i)).bind(&actor).bind(&patient).execute(&db).await.unwrap();
            }
            // Sorting after the cursor position (tied date and stamp, larger id): returned once.
            for i in 900_001..=900_005u32 {
                sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,arrangement_status,performed_on,facility,transfused_group,quantity,unit) VALUES(?1,'2024-01-01','2024-01-01',?2,?3,'pending','2024-01-01','Synthetic','A+',1,'units')")
                    .bind(format!("00000000-0000-4000-8000-{i:012}")).bind(&actor).bind(&patient).execute(&db).await.unwrap();
            }
        };
        let ((code, body), ()) = tokio::join!(fetch, write);
        request_time += started.elapsed();
        assert_eq!(code, 200, "{body}");
        if pages == 30 {
            passed.extend((1..=5).map(late));
        }
        seen.extend(
            body["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| key(r).to_owned()),
        );
        pages += 1;
        if pages == 40 {
            // Remove three rows already returned and three not yet reached.
            let gone_seen = [&seen[10], &seen[2_000], &seen[3_999]];
            let gone_ahead = [
                "00000000-0000-4000-8000-000000009000",
                "00000000-0000-4000-8000-000000009500",
                "00000000-0000-4000-8000-000000010000",
            ];
            assert!(gone_ahead.iter().all(|id| !seen.iter().any(|s| s == id)));
            for id in gone_seen.iter().map(|s| s.as_str()).chain(gone_ahead) {
                sqlx::query("UPDATE transfusions SET deleted_at='2025-01-02' WHERE id=?")
                    .bind(id)
                    .execute(&db)
                    .await
                    .unwrap();
            }
            unseen_removed.extend(gone_ahead.map(String::from));
        }
        match body["meta"]["next_cursor"].as_str() {
            Some(next) => cursor = format!("&cursor={next}"),
            None => break,
        }
    }
    let walk_statements = statements() - before;
    // Independent ordering over every row ever in the window, deleted or not.
    let all: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT id FROM transfusions WHERE patient_id=? AND coalesce(performed_on,due_on) BETWEEN '{window}'
         ORDER BY coalesce(performed_on,due_on) DESC, created_at DESC, id ASC"
    )))
    .bind(&patient)
    .fetch_all(&db)
    .await
    .unwrap();
    let expected: Vec<String> = all
        .into_iter()
        .filter(|id| !passed.contains(id) && !unseen_removed.contains(id))
        .collect();
    let unique: std::collections::HashSet<&String> = seen.iter().collect();
    assert_eq!(unique.len(), seen.len(), "duplicate ids across pages");
    assert_eq!(seen.len(), expected.len());
    assert_eq!(
        seen, expected,
        "seek walk differs from independent SQL order"
    );
    // Boundary dates: both edges included, neighbours outside the window excluded.
    let edges: Vec<(String, String)> =
        sqlx::query_as("SELECT id, performed_on FROM transfusions WHERE id LIKE '00000002-%'")
            .fetch_all(&db)
            .await
            .unwrap();
    for (id, on) in edges {
        let inside = ("2024-01-01"..="2024-01-03").contains(&on.as_str());
        assert_eq!(seen.contains(&id), inside, "{id} on {on}");
    }
    // Last page: short, carries the oldest tied row and no further cursor.
    assert_eq!(pages, seen.len().div_ceil(100));
    assert_eq!(seen.last().unwrap(), "00000000-0000-4000-8000-000000900005");
    eprintln!(
        "10k window walk: {} rows in {pages} pages, {:?} in requests ({:?} per page), {walk_statements} SQL statements ({:.1} per page)",
        seen.len(),
        request_time,
        request_time / pages as u32,
        walk_statements as f64 / pages as f64
    );

    // Numeric offsets are no longer positions; they are refused, not misread.
    let (code, body) = c.envelope("transfusions?limit=100&cursor=9999").await;
    assert_eq!(
        (code, body["error"]["code"].as_str()),
        (400, Some("INVALID_CURSOR"))
    );
    c.get("transfusions?from=2024-02-30", 400).await;
    c.get("vouchers?limit=101", 400).await;
}

/// Rows sharing one event date and one creation stamp, so only the id orders them.
async fn tied_clinical_rows(
    db: &sqlx::SqlitePool,
    patient: &str,
    prefix: u32,
    range: std::ops::Range<u32>,
) {
    let actor: String = sqlx::query_scalar("SELECT created_by FROM patients WHERE id=?")
        .bind(patient)
        .fetch_one(db)
        .await
        .unwrap();
    let panel: String = sqlx::query_scalar(
        "SELECT id FROM lab_test_types WHERE deleted_at IS NULL ORDER BY name LIMIT 1",
    )
    .fetch_one(db)
    .await
    .unwrap();
    for i in range {
        let id = format!("{prefix:08}-0000-4000-8000-{i:012}");
        let sql = match prefix {
            7 => "INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,arrangement_status,performed_on,facility,transfused_group,quantity,unit) VALUES(?1,'2024-03-01T00:00:00Z','2024-03-01T00:00:00Z',?2,?3,'pending','2024-03-01','Synthetic','A+',1,'units')",
            6 => "INSERT INTO lab_orders(id,created_at,updated_at,created_by,patient_id,test_type_id,due_on) VALUES(?1,'2024-03-01T00:00:00Z','2024-03-01T00:00:00Z',?2,?3,?4,'2024-03-01')",
            8 => "INSERT INTO doctor_consultations(id,created_at,updated_at,created_by,patient_id,scheduled_on,status,doctor,facility,purpose) VALUES(?1,'2024-03-01T00:00:00Z','2024-03-01T00:00:00Z',?2,?3,'2024-03-01','scheduled','Synthetic','Centre','Review')",
            _ => "INSERT INTO lab_reports(id,created_at,updated_at,created_by,patient_id,test_type_id,test_date,lab_name) VALUES(?1,'2024-03-01T00:00:00Z','2024-03-01T00:00:00Z',?2,?3,?4,'2024-03-01','Synthetic')",
        };
        sqlx::query(sql)
            .bind(&id)
            .bind(&actor)
            .bind(patient)
            .bind(&panel)
            .execute(db)
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn clinical_pages_survive_tied_inserts_and_deletes_between_pages() {
    let (c, _dir, patient, db) = Client::fixture().await;
    for (prefix, table, path) in [
        (7u32, "transfusions", "transfusions"),
        (8, "doctor_consultations", "consultations"),
        (9, "lab_reports", "lab-reports"),
        (6, "lab_orders", "lab-orders"),
    ] {
        tied_clinical_rows(&db, &patient, prefix, 100..130).await;
        let filter = format!("{path}?patient_id={patient}&from=2024-03-01&to=2024-03-01&limit=10");
        let mut seen = Vec::<String>::new();
        let mut cursor = String::new();
        for page in 0..4 {
            let (code, body) = c.envelope(&format!("{filter}{cursor}")).await;
            assert_eq!(code, 200, "{path} page {page}: {body}");
            seen.extend(
                body["data"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|r| key(r).to_owned()),
            );
            match page {
                // Two rows that sort ahead of the cursor arrive, one row that sorts after it.
                0 => {
                    tied_clinical_rows(&db, &patient, prefix, 1..3).await;
                    tied_clinical_rows(&db, &patient, prefix, 200..201).await;
                }
                // Two rows already returned are removed.
                1 => {
                    sqlx::query(sqlx::AssertSqlSafe(format!(
                        "UPDATE {table} SET deleted_at='2024-03-02T00:00:00Z' WHERE id IN (?1,?2)"
                    )))
                    .bind(format!("{prefix:08}-0000-4000-8000-{:012}", 110))
                    .bind(format!("{prefix:08}-0000-4000-8000-{:012}", 111))
                    .execute(&db)
                    .await
                    .unwrap();
                }
                _ => {}
            }
            match body["meta"]["next_cursor"].as_str() {
                Some(next) => cursor = format!("&cursor={next}"),
                None => break,
            }
        }
        let expected: Vec<String> = (100..130)
            .chain(200..201)
            .map(|i| format!("{prefix:08}-0000-4000-8000-{i:012}"))
            .collect();
        assert_eq!(
            seen, expected,
            "{path}: duplicated or skipped rows across pages"
        );
    }
    // Undated catalogs keep their order (name, or display order then name) page by page.
    for path in ["lab-test-types", "lab-metrics"] {
        let whole: Vec<String> = c
            .get(&format!("{path}?limit=100"), 200)
            .await
            .as_array()
            .unwrap()
            .iter()
            .map(|r| key(r).to_owned())
            .collect();
        assert!(whole.len() > 3, "{path}");
        let (mut seen, mut cursor) = (Vec::new(), String::new());
        loop {
            let (code, body) = c.envelope(&format!("{path}?limit=3{cursor}")).await;
            assert_eq!(code, 200, "{body}");
            seen.extend(
                body["data"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|r| key(r).to_owned()),
            );
            match body["meta"]["next_cursor"].as_str() {
                Some(next) => cursor = format!("&cursor={next}"),
                None => break,
            }
        }
        assert_eq!(seen, whole, "{path}");
        let (code, body) = c.envelope(&format!("{path}?patient_id={patient}")).await;
        assert_eq!(
            (code, body["error"]["code"].as_str()),
            (400, Some("INVALID_INPUT"))
        );
    }
}

/// A new session for a user made by `Client::restricted`.
async fn login_as(c: &Client, username: &str) -> String {
    let body = json!({"username":username,"password":"synthetic-only-123"});
    c.post("auth/login", body, 200).await["token"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn cursors_reject_malformed_stale_cross_filter_and_cross_user_and_recheck_access() {
    let (c, _dir, patient, db) = Client::fixture().await;
    tied_clinical_rows(&db, &patient, 7, 100..106).await;
    tied_clinical_rows(&db, &patient, 8, 100..106).await;
    tied_clinical_rows(&db, &patient, 9, 100..106).await;
    let other = c
        .child(
            &patient,
            "Second Child",
            c.family_of(&patient).await,
            json!({}),
        )
        .await;
    let code = |b: &Value| b["error"]["code"].as_str().unwrap_or("").to_owned();
    let first = |path: String| {
        let c = &c;
        async move {
            let (status, body) = c.envelope(&path).await;
            assert_eq!(status, 200, "{path} {body}");
            body["meta"]["next_cursor"]
                .as_str()
                .expect("second page")
                .to_owned()
        }
    };
    let lists = [
        format!("transfusions?patient_id={patient}&limit=2"),
        format!("consultations?patient_id={patient}&status=scheduled&limit=2"),
        format!("lab-reports?patient_id={patient}&from=2024-01-01&limit=2"),
        "patients?q=child&limit=1".to_string(),
    ];
    let other_filter = [
        format!("transfusions?patient_id={}&limit=2", key(&other)),
        format!("consultations?patient_id={patient}&status=completed&limit=2"),
        format!("lab-reports?patient_id={patient}&from=2024-01-02&limit=2"),
        "patients?q=second&limit=1".to_string(),
    ];
    let second = c.restricted(&[]).await;
    for (list, crossed) in lists.iter().zip(&other_filter) {
        let cursor = first(list.clone()).await;
        let (ok, _) = c.envelope(&format!("{list}&cursor={cursor}")).await;
        assert_eq!(ok, 200, "{list}");
        // A smaller page size continues the same sequence.
        let (ok, _) = c
            .envelope(&format!(
                "{}&limit=1&cursor={cursor}",
                list.rsplit_once("&limit").unwrap().0
            ))
            .await;
        assert_eq!(ok, 200, "{list} with another page size");
        // Flip one character inside the signature part near the end of the token.
        let mut flipped = cursor.clone().into_bytes();
        let at = flipped.len() - 12;
        flipped[at] = if flipped[at] == b'A' { b'B' } else { b'A' };
        let flipped = String::from_utf8(flipped).unwrap();
        for bad in [
            "25",
            "0",
            "not-a-cursor",
            "%25%25",
            &"A".repeat(1025),
            &flipped,
        ] {
            let (status, body) = c.envelope(&format!("{list}&cursor={bad}")).await;
            assert_eq!(
                (status, code(&body)),
                (400, "INVALID_CURSOR".into()),
                "{list} {bad:.20}"
            );
        }
        let (status, body) = c.envelope(&format!("{crossed}&cursor={cursor}")).await;
        assert_eq!(
            (status, code(&body)),
            (400, "INVALID_CURSOR".into()),
            "cross-filter {list}"
        );
        let (status, body) = second.envelope(&format!("{list}&cursor={cursor}")).await;
        assert_eq!(
            (status, code(&body)),
            (400, "INVALID_CURSOR".into()),
            "cross-user {list}"
        );
    }
    // A cursor never moves between endpoints, even with identical filters.
    let cursor = first(format!("transfusions?patient_id={patient}&limit=2")).await;
    for path in ["consultations", "lab-reports"] {
        let (status, body) = c
            .envelope(&format!(
                "{path}?patient_id={patient}&limit=2&cursor={cursor}"
            ))
            .await;
        assert_eq!(
            (status, code(&body)),
            (400, "INVALID_CURSOR".into()),
            "{path}"
        );
    }
    // Aid and voucher cursors now carry the user as well.
    let cursor = {
        let actor: String = sqlx::query_scalar("SELECT created_by FROM patients WHERE id=?")
            .bind(&patient)
            .fetch_one(&db)
            .await
            .unwrap();
        for i in 1..=3 {
            sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,fund,amount_paisa) VALUES(?1,'2024-01-01','2024-01-01',?2,?3,'2024-01-01','noncash','general',100)")
                .bind(format!("00000001-0000-4000-8000-{i:012}")).bind(&actor).bind(format!("TEST-{i}"))
                .execute(&db).await.unwrap();
        }
        first("vouchers?sort=date&fund=general&limit=1".into()).await
    };
    let (status, body) = second
        .envelope(&format!(
            "vouchers?sort=date&fund=general&limit=1&cursor={cursor}"
        ))
        .await;
    assert_eq!((status, code(&body)), (400, "INVALID_CURSOR".into()));

    // After a restart every cursor is stale (the signing key lived only in that run).
    let dir = tempfile::tempdir().unwrap();
    let restarted = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let mut again = Client {
        setup: restarted.setup.clone(),
        router: thalas::router(restarted, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    again.token = again
        .post(
            "auth/login",
            json!({"username":"staff","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    let list = format!("transfusions?patient_id={patient}&limit=2");
    let cursor = first(list.clone()).await;
    let (status, body) = again.envelope(&format!("{list}&cursor={cursor}")).await;
    assert_eq!((status, code(&body)), (410, "STALE_CURSOR".into()));

    // Authorization is checked again on every page, and redaction follows the
    // grants in force when each page is read. A grant change ends the user's
    // sessions; the same user's next session may continue the sequence.
    let mut viewer = c
        .restricted(&[("transfusions", "view"), ("blood_donors", "view")])
        .await;
    let donor = c.donor(&patient, "A+").await;
    sqlx::query("UPDATE transfusions SET actual_donor_id=? WHERE id LIKE '00000007-%'")
        .bind(key(&donor))
        .execute(&db)
        .await
        .unwrap();
    let (status, body) = viewer.envelope(&list).await;
    assert_eq!(status, 200);
    assert!(body["data"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["actual_donor_id"] == key(&donor)));
    let cursor = body["meta"]["next_cursor"].as_str().unwrap().to_owned();
    let (account, username): (String, String) =
        sqlx::query_as("SELECT id, username FROM users ORDER BY rowid DESC LIMIT 1")
            .fetch_one(&db)
            .await
            .unwrap();
    let regrant = |grants: &[(&str, &str)]| {
        let mut matrix = thalas::core::rbac::defaults(false);
        for (k, v) in grants {
            matrix.insert(k.to_string(), v.to_string());
        }
        let (c, account) = (&c, &account);
        async move {
            let user = c.get(&format!("users/{account}"), 200).await["user"].clone();
            c.send(
                "PUT",
                &format!("users/{account}/permissions"),
                json!(matrix),
                rev(&user),
                200,
            )
            .await;
        }
    };
    regrant(&[("transfusions", "view"), ("blood_donors", "none")]).await;
    let (status, _) = viewer.envelope(&format!("{list}&cursor={cursor}")).await;
    assert_eq!(status, 401);
    viewer.token = login_as(&viewer, &username).await;
    let (status, body) = viewer.envelope(&format!("{list}&cursor={cursor}")).await;
    assert_eq!(status, 200, "{body}");
    assert!(!body["data"].as_array().unwrap().is_empty());
    assert!(body["data"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["actual_donor_id"].is_null()));
    regrant(&[("transfusions", "none")]).await;
    viewer.token = login_as(&viewer, &username).await;
    let (status, body) = viewer.envelope(&format!("{list}&cursor={cursor}")).await;
    assert_eq!((status, code(&body)), (403, "FORBIDDEN".into()));
    regrant(&[("transfusions", "view")]).await;
    viewer.token = login_as(&viewer, &username).await;
    viewer.post("auth/logout", json!({}), 200).await;
    let (status, _) = viewer.envelope(&format!("{list}&cursor={cursor}")).await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn directory_lookup_is_bounded_and_pages_through_new_registrations() {
    let (c, _dir, patient, _db) = Client::fixture().await;
    let family = c.family_of(&patient).await;
    for n in 0..4 {
        c.child(
            &patient,
            &format!("Paged Child {n}"),
            family.clone(),
            json!({}),
        )
        .await;
    }
    let (status, body) = c.envelope("patients?q=child&limit=2").await;
    assert_eq!(status, 200);
    let mut seen: Vec<String> = body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| key(r).to_owned())
        .collect();
    // A registration arriving between pages sorts first and must not shift the next page.
    let newest = c
        .child(&patient, "Paged Child late", family.clone(), json!({}))
        .await;
    let mut cursor = body["meta"]["next_cursor"].as_str().map(str::to_owned);
    while let Some(next) = cursor {
        let (status, body) = c
            .envelope(&format!("patients?q=child&limit=2&cursor={next}"))
            .await;
        assert_eq!(status, 200);
        seen.extend(
            body["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| key(r).to_owned()),
        );
        cursor = body["meta"]["next_cursor"].as_str().map(str::to_owned);
    }
    assert_eq!(seen.len(), 5, "{seen:?}");
    assert!(!seen.contains(&key(&newest).to_owned()));
    let unique: std::collections::HashSet<&String> = seen.iter().collect();
    assert_eq!(unique.len(), 5);
    // Free text is bounded; the bound itself is accepted.
    let at_limit = "a".repeat(100);
    c.get(&format!("patients?q={at_limit}"), 200).await;
    let (status, body) = c.envelope(&format!("patients?q={at_limit}b")).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (400, Some("INVALID_INPUT"))
    );
    c.get("patients?limit=101", 400).await;
    c.get("patients?limit=0", 400).await;
    c.get("patients?q=child&page=2", 400).await;
    // Directory access is unchanged: profile view is still required.
    let blocked = c.restricted(&[("profile", "none")]).await;
    blocked.get("patients?q=child", 403).await;
}

#[tokio::test]
async fn archived_child_is_hidden_from_operational_reports_but_preserves_stock_and_ledger() {
    let (c, _dir, p, _) = Client::fixture().await;
    let today = day(0);
    let month = &today[..7];
    let m = c.item("Report fixture", 0).await;
    let batch = c.receive(&m, 2, 90, "purchased").await;
    c.post("issues", issue(&p, &batch, 1), 201).await;
    c.post("transfusions",json!({"patient_id":p,"performed_on":today,"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","next_due_on":day(21)}),201).await;
    c.post("consultations",json!({"patient_id":p,"scheduled_on":today,"completed_on":today,"status":"completed","doctor":"Demo","facility":"Centre","purpose":"Test"}),201).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let mut aid = payment(&p, key(cash));
    aid["paid_on"] = json!(today);
    c.post("aid", aid, 201).await;
    let reports = [
        "area",
        "blood-groups",
        "deserving-families",
        "monthly-transfusions",
        "monthly-checkups",
        "dispensed",
        "assistance",
        "stock",
        "income-expense",
        "categories",
        "utilization",
        "ledger",
    ];
    let mut baseline = vec![];
    for name in reports {
        let path = format!("reports/{name}?month={month}");
        let before = c.get(&path, 200).await;
        if baseline.len() < 8 || name == "ledger" {
            assert!(!before["rows"].as_array().unwrap().is_empty(), "{name}");
        }
        baseline.push((path, before));
    }
    let path = format!("patients/{p}");
    let profile = c.get(&path, 200).await;
    c.send(
        "DELETE",
        &path,
        json!({"reason":"Synthetic archive"}),
        rev(&profile["patient"]),
        200,
    )
    .await;
    for (index, (url, before)) in baseline.iter().enumerate() {
        let after = c.get(url, 200).await;
        if index < 7 {
            // Count reports keep zero rows and a Total row; nothing may still count the child.
            let counted: Vec<_> = after["rows"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|r| {
                    !(url.contains("/area") || url.contains("/blood-groups"))
                        || r[0] != "Total" && r.as_array().unwrap().last().unwrap() != "0"
                })
                .collect();
            assert!(counted.is_empty(), "{url}: {counted:?}");
        } else {
            assert_eq!(after, *before, "{url}");
        }
    }
}

fn household(tier: &str) -> Value {
    json!({"father_name":"Synthetic Father","father_alive":true,"members":3,"earners":1,
        "affected_children":1,"housing":"rented","tier":tier,"income_paisa":5000})
}
async fn count(db: &sqlx::SqlitePool, sql: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(db)
        .await
        .unwrap()
}
/// Parses a formatted amount such as "-1,234.05" back into whole paisa.
fn paisa(text: &str) -> i64 {
    let digits = text.trim_start_matches('-').replace(',', "");
    let (whole, fraction) = digits.split_once('.').unwrap();
    assert_eq!(fraction.len(), 2, "{text}");
    let n = whole.parse::<i64>().unwrap() * 100 + fraction.parse::<i64>().unwrap();
    if text.starts_with('-') {
        -n
    } else {
        n
    }
}
impl Client {
    /// Registers another synthetic child in the village of `like`, in `family` (an existing household
    /// as {"id":..} or a new one).
    async fn child(&self, like: &str, name: &str, family: Value, extra: Value) -> Value {
        let base = &self.get(&format!("patients/{like}"), 200).await["patient"];
        let mut patient = json!({"full_name":name,"dob":"2019-03-01","gender":"male","blood_group":"A+",
            "address":"Synthetic","village_id":base["village_id"],"phone":"0300-0000000",
            "lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"});
        for (k, v) in extra.as_object().unwrap() {
            patient[k] = v.clone();
        }
        self.post("patients", json!({"patient":patient,"family":family,"support":{"effective_on":"2025-01-01",
            "reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,
            "financial_assistance":true},"media_ids":[]}), 201).await
    }
    async fn family_of(&self, p: &str) -> Value {
        json!({"id":self.get(&format!("patients/{p}"), 200).await["patient"]["family_id"]})
    }
}

#[tokio::test]
async fn donor_hold_days_89_and_90_linkage_correction_rollback_and_denials() {
    let (c, _dir, p, db) = Client::fixture().await;
    let first = c.donor(&p, "A+").await;
    let second = c.donor(&p, "A+").await;
    let url = |d: &Value| format!("blood-donors/{}", key(d));
    let done = |on: i64, d: &Value| {
        json!({"patient_id":p,"performed_on":day(on),"facility":"Demo","transfused_group":"A+",
            "pre_hb":8,"quantity":1,"unit":"units","reaction":"none","actual_donor_id":key(d)})
    };
    // Day 90 after an unlinked transfusion releases the provisional hold; day 89 still holds.
    c.post("transfusions", done(-90, &first), 201).await;
    let t89 = c.post("transfusions", done(-89, &second), 201).await;
    let a = c.get(&url(&first), 200).await;
    assert_eq!(
        (a["ready"].clone(), a["next_eligible_date"].clone()),
        (json!(true), json!(day(0)))
    );
    let b = c.get(&url(&second), 200).await;
    assert_eq!(
        (b["ready"].clone(), b["next_eligible_date"].clone()),
        (json!(false), json!(day(1)))
    );
    // No collection date is invented for either donor.
    assert!(a["last_donation_date"].is_null() && b["last_donation_date"].is_null());
    assert_eq!(count(&db, "SELECT count(*) FROM blood_donations").await, 0);
    let today = c.get("blood-donors?eligible_today=true", 200).await;
    assert_eq!(today.as_array().unwrap().len(), 1);
    assert_eq!(today[0]["id"], first["id"]);
    let demand = c.get("demand", 200).await;
    assert_eq!(by(&demand, "group", "A+")["ready"], 1);
    // Denied: changing the donor needs blood_donors.V; linking a donation needs transfusions.V and donor edit.
    let correction = json!({"actual_donor_id":key(&first),"reason":"Donor corrected"});
    let path = format!("transfusions/{}", key(&t89));
    let no_donors = c.restricted(&[("blood_donors", "none")]).await;
    no_donors
        .send("PATCH", &path, correction.clone(), rev(&t89), 403)
        .await;
    let link = json!({"donor_id":key(&second),"donated_on":day(-89),"transfusion_id":key(&t89)});
    let no_transfusions = c
        .restricted(&[("transfusions", "none"), ("blood_donors", "edit")])
        .await;
    no_transfusions
        .post("blood-donations", link.clone(), 403)
        .await;
    let viewer = c.restricted(&[("blood_donors", "view")]).await;
    viewer.post("blood-donations", link.clone(), 403).await;
    // A donation linked to a transfusion given by another donor is refused and changes nothing.
    let wrong = json!({"donor_id":key(&first),"donated_on":day(-89),"transfusion_id":key(&t89)});
    c.post("blood-donations", wrong.clone(), 400).await;
    assert_eq!(c.get(&url(&first), 200).await, a);
    assert_eq!(c.get(&url(&second), 200).await, b);
    // Correcting the donor moves the hold and keeps the audit trail.
    let fixed = c.send("PATCH", &path, correction, rev(&t89), 200).await;
    assert_eq!(fixed["actual_donor_id"], first["id"]);
    let b = c.get(&url(&second), 200).await;
    assert_eq!(b["ready"], true);
    assert!(b["next_eligible_date"].is_null());
    let a = c.get(&url(&first), 200).await;
    assert_eq!(
        (a["ready"].clone(), a["next_eligible_date"].clone()),
        (json!(false), json!(day(1)))
    );
    assert_eq!(
        count(&db, &format!("SELECT count(*) FROM audit_logs WHERE record_id='{}' AND action='UPDATE' AND reason='Donor corrected'", key(&t89))).await,
        1
    );
    // A completion that fails later in its transaction leaves the donor's hold untouched.
    c.post("transfusions", json!({"patient_id":p,"due_on":day(5)}), 201)
        .await;
    let rows = count(&db, "SELECT count(*) FROM transfusions").await;
    let mut failing = done(-1, &second);
    failing["next_due_on"] = json!(day(30));
    c.post("transfusions", failing, 409).await;
    assert_eq!(count(&db, "SELECT count(*) FROM transfusions").await, rows);
    assert_eq!(c.get(&url(&second), 200).await, b);
    // Linking a real synthetic donation records its own date; the hold follows the latest evidence.
    // The first donor also gave for an unlinked transfusion the day before, so it is entered as
    // an old record with a reason (0.1.8 90-day rule).
    let mut wrong = wrong;
    c.post("blood-donations", wrong.clone(), 409).await;
    wrong["historical"] = json!(true);
    wrong["reason"] = json!("Synthetic paper record");
    let donation = c.post("blood-donations", wrong, 201).await;
    let a = c.get(&url(&first), 200).await;
    assert_eq!(a["last_donation_date"], day(-89));
    assert_eq!(
        (a["ready"].clone(), a["next_eligible_date"].clone()),
        (json!(false), json!(day(1)))
    );
    assert_eq!(by(&c.get("demand", 200).await, "group", "A+")["ready"], 1);
    let updated = c
        .send(
            "PATCH",
            &path,
            json!({"actual_donor_id":key(&second),"reason":"Check link"}),
            rev(&fixed),
            200,
        )
        .await;
    assert_eq!(updated["donation_mismatch"], true);
    assert_eq!(no_donors.get(&path, 200).await["donation_mismatch"], false);
    assert_eq!(count(&db,&format!("SELECT count(*) FROM blood_donations WHERE id='{}' AND donor_id='{}' AND deleted_at IS NULL",key(&donation),key(&first))).await,1);
    assert_eq!(count(&db,"SELECT count(*) FROM audit_logs WHERE reason='Linked donation requires separate correction'").await,1);
}

#[tokio::test]
async fn early_completion_matches_its_booking_and_keeps_other_bookings_and_reservations() {
    let (c, _dir, p, db) = Client::fixture().await;
    let sibling = c
        .child(&p, "Second Child", c.family_of(&p).await, json!({}))
        .await;
    let s = key(&sibling).to_string();
    let (d1, d2) = (c.donor(&p, "A+").await, c.donor(&p, "A+").await);
    let open1 = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    let open2 = c
        .post("transfusions", json!({"patient_id":s,"due_on":day(4)}), 201)
        .await;
    assert_eq!(c.reserve(key(&open1), rev(&open1), key(&d1)).await, 200);
    assert_eq!(c.reserve(key(&open2), rev(&open2), key(&d2)).await, 200);
    let superseded = "SELECT count(*) FROM audit_logs WHERE reason='Superseded by completion'";
    let open = |patient: &str| {
        format!("SELECT count(*) FROM transfusions WHERE patient_id='{patient}' AND performed_on IS NULL AND deleted_at IS NULL")
    };
    let event = |patient: &str| {
        json!({"patient_id":patient,"performed_on":day(0),"facility":"Demo","transfused_group":"A+",
            "pre_hb":8,"quantity":1,"unit":"units","reaction":"none"})
    };
    // An early completion that names its booking closes that booking and frees its reservation.
    let mut early = event(&p);
    early["due_on"] = json!(day(3));
    early["next_due_on"] = json!(day(21));
    let k = id();
    let (status, first) = c.keyed("transfusions", &early, &k).await;
    assert_eq!(status, 201);
    // Replay with the same key returns the same record and supersedes nothing more.
    let (_, again) = c.keyed("transfusions", &early, &k).await;
    assert_eq!(again["data"], first["data"]);
    assert_eq!(count(&db, superseded).await, 1);
    assert_eq!(count(&db, &open(&p)).await, 1);
    let next = c.get(&format!("patients/{p}"), 200).await["next_due"].clone();
    assert_eq!(next, day(21));
    assert!(c.get(&format!("blood-donors/{}", key(&d1)), 200).await["reserved"].is_null());
    // The sibling's future booking and its reservation are untouched.
    assert_eq!(
        c.get(&format!("blood-donors/{}", key(&d2)), 200).await["reserved"],
        open2["id"]
    );
    // An early completion that names no booking and no next date leaves the booking open
    // (no early window is assumed).
    c.post("transfusions", event(&s), 201).await;
    assert_eq!(count(&db, &open(&s)).await, 1);
    assert_eq!(
        c.get(&format!("blood-donors/{}", key(&d2)), 200).await["reserved"],
        open2["id"]
    );
    // A new next date while another booking is open is refused and leaves nothing behind.
    let mut clash = event(&s);
    clash["performed_on"] = json!(day(-1));
    clash["next_due_on"] = json!(day(30));
    c.post("transfusions", clash, 409).await;
    assert_eq!(
        count(
            &db,
            &format!("SELECT count(*) FROM transfusions WHERE patient_id='{s}'")
        )
        .await,
        2
    );
    // Correcting the old completion never supersedes the current booking.
    let done = &first["data"];
    c.send(
        "PATCH",
        &format!("transfusions/{}", key(done)),
        json!({"facility":"Corrected","reason":"Typo"}),
        rev(done),
        200,
    )
    .await;
    assert_eq!(count(&db, &open(&p)).await, 1);
    assert_eq!(count(&db, superseded).await, 1);

    // Check-ups: two similar future bookings and one with another doctor.
    let visit = |on: i64, doctor: &str| {
        json!({"patient_id":p,"scheduled_on":day(on),"status":"scheduled","doctor":doctor,
            "facility":"Centre","purpose":"Review"})
    };
    let near = c.post("consultations", visit(3, "Demo"), 201).await;
    let later = c.post("consultations", visit(30, "Demo"), 201).await;
    let other = c.post("consultations", visit(3, "Other"), 201).await;
    let mut seen = visit(3, "Demo");
    seen["status"] = json!("completed");
    seen["completed_on"] = json!(day(0));
    let k = id();
    let (status, visit_row) = c.keyed("consultations", &seen, &k).await;
    assert_eq!(status, 201);
    assert_eq!(
        c.keyed("consultations", &seen, &k).await.1["data"],
        visit_row["data"]
    );
    let ids = |rows: Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    let listed = ids(c.get(&format!("consultations?patient_id={p}"), 200).await);
    assert!(
        !listed.contains(&key(&near).to_string()),
        "matching early booking stays open"
    );
    assert!(listed.contains(&key(&later).to_string()) && listed.contains(&key(&other).to_string()));
    assert_eq!(count(&db, superseded).await, 2);
    // Correcting the visit, or a visit on another date, leaves the later booking alone.
    let row = &visit_row["data"];
    c.send(
        "PATCH",
        &format!("consultations/{}", key(row)),
        json!({"weight_kg":21,"reason":"Corrected"}),
        rev(row),
        200,
    )
    .await;
    let mut today = visit(0, "Demo");
    today["status"] = json!("completed");
    today["completed_on"] = json!(day(0));
    c.post("consultations", today, 201).await;
    let listed = ids(c.get(&format!("consultations?patient_id={p}"), 200).await);
    assert!(listed.contains(&key(&later).to_string()) && listed.contains(&key(&other).to_string()));
    assert_eq!(count(&db, superseded).await, 2);
}

#[tokio::test]
async fn allergy_blank_none_and_recorded_warnings_across_profile_and_print() {
    let (c, _dir, p, _) = Client::fixture().await;
    let family = c.family_of(&p).await;
    let blank = c
        .child(&p, "Blank Allergy", family.clone(), json!({"allergies":""}))
        .await;
    let none = c
        .child(
            &p,
            "None Allergy",
            family.clone(),
            json!({"allergies":"None"}),
        )
        .await;
    let recorded = c
        .child(
            &p,
            "Recorded Allergy",
            family,
            json!({"allergies":"Penicillin","hiv":"positive"}),
        )
        .await;
    for (child, raw, warnings) in [
        (p.as_str(), Value::Null, json!([])),
        (key(&blank), json!(""), json!([])),
        (key(&none), json!("None"), json!([])),
        (
            key(&recorded),
            json!("Penicillin"),
            json!(["Allergies: Penicillin", "HIV"]),
        ),
    ] {
        let profile = c.get(&format!("patients/{child}"), 200).await;
        let mut views = vec![profile];
        for template in ["patient-file", "registration-slip"] {
            let out = c
                .post(
                    &format!("outputs/{template}"),
                    json!({"format":"a4","id":child}),
                    200,
                )
                .await;
            views.push(out["sections"].clone());
        }
        for view in views {
            // A blank entry is never turned into "none", and "none" never becomes a warning.
            let stored = &view["patient"]["allergies"];
            assert!(
                stored == &raw || raw == json!("") && stored.is_null(),
                "{child}"
            );
            assert_eq!(view["warnings"], warnings, "{child}");
        }
    }
}

#[tokio::test]
async fn two_child_household_archive_restore_and_inactive_child_in_reports() {
    let (c, _dir, p, db) = Client::fixture().await;
    let today = day(0);
    let month = &today[..7];
    let sibling = c
        .child(&p, "Second Child", c.family_of(&p).await, json!({}))
        .await;
    let s = key(&sibling).to_string();
    let other = c
        .child(&p, "Inactive Child", household("zakat_eligible"), json!({}))
        .await;
    let o = key(&other).to_string();
    let m = c.item("Report fixture", 0).await;
    let batch = c.receive(&m, 2, 90, "purchased").await;
    let cash = c.get("payment-accounts", 200).await[0].clone();
    for child in [p.as_str(), &s, &o] {
        c.post("issues", issue(child, &batch, 1), 201).await;
        c.post("transfusions",json!({"patient_id":child,"performed_on":today,"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","next_due_on":day(21)}),201).await;
        c.post("consultations",json!({"patient_id":child,"scheduled_on":today,"completed_on":today,"status":"completed","doctor":"Demo","facility":"Centre","purpose":"Test"}),201).await;
        let mut aid = payment(child, key(&cash));
        aid["paid_on"] = json!(today);
        c.post("aid", aid, 201).await;
    }
    let profile = c.get(&format!("patients/{o}"), 200).await;
    c.send(
        "POST",
        &format!("patients/{o}/lifecycle"),
        json!({"lifecycle_status":"transferred","status_date":today,"status_note":"Moved"}),
        rev(&profile["patient"]),
        200,
    )
    .await;
    let counted = [
        "area",
        "blood-groups",
        "deserving-families",
        "monthly-transfusions",
        "monthly-checkups",
        "assistance",
    ];
    let fixed = [
        "stock",
        "income-expense",
        "categories",
        "utilization",
        "ledger",
    ];
    let snapshot = || async {
        let mut sizes = vec![];
        for name in counted {
            let r = c.get(&format!("reports/{name}?month={month}"), 200).await;
            let rows = r["rows"].as_array().unwrap().clone();
            // area and blood-groups count children in their last column.
            sizes.push(if matches!(name, "area" | "blood-groups") {
                rows.iter()
                    .filter(|x| x[0] != "Total")
                    .map(|x| {
                        x.as_array()
                            .unwrap()
                            .last()
                            .unwrap()
                            .as_str()
                            .unwrap()
                            .parse::<i64>()
                            .unwrap()
                    })
                    .sum()
            } else {
                rows.len() as i64
            });
        }
        let dispensed = c
            .get(&format!("reports/dispensed?month={month}"), 200)
            .await;
        sizes.push(
            dispensed["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| x[3].as_str().unwrap().parse::<i64>().unwrap())
                .sum(),
        );
        let o = c.get(&format!("dashboard?month={month}"), 200).await;
        sizes.push(o["active"].as_i64().unwrap());
        sizes.push(o["transfusions"].as_i64().unwrap());
        let mut unchanged = vec![];
        for name in fixed {
            unchanged.push(c.get(&format!("reports/{name}?month={month}"), 200).await);
        }
        (sizes, unchanged)
    };
    // Columns: area, blood-groups, deserving families, transfusions, check-ups, assistance,
    // units dispensed, active children KPI, transfusion KPI. The transferred child leaves the
    // active-only counts but its events stay in the monthly activity reports (current rule).
    let (before, ledger) = snapshot().await;
    assert_eq!(before, vec![2, 2, 1, 3, 3, 3, 3, 2, 3]);
    let archive = |child: String| {
        let c = &c;
        async move {
            let profile = c.get(&format!("patients/{child}"), 200).await;
            c.send(
                "DELETE",
                &format!("patients/{child}"),
                json!({"reason":"Synthetic archive"}),
                rev(&profile["patient"]),
                200,
            )
            .await;
        }
    };
    archive(p.clone()).await;
    let (after, same) = snapshot().await;
    // The household keeps its place on the deserving list through the remaining child.
    assert_eq!(after, vec![1, 1, 1, 2, 2, 2, 2, 1, 2]);
    assert_eq!(same, ledger);
    archive(s.clone()).await;
    let (empty, same) = snapshot().await;
    assert_eq!(empty, vec![0, 0, 0, 1, 1, 1, 1, 0, 1]);
    assert_eq!(same, ledger);
    let stamp: String = sqlx::query_scalar("SELECT updated_at FROM patients WHERE id=?")
        .bind(&p)
        .fetch_one(&db)
        .await
        .unwrap();
    c.send(
        "POST",
        &format!("patients/{p}/restore"),
        json!({"reason":"Synthetic restore"}),
        &stamp,
        200,
    )
    .await;
    let (restored, same) = snapshot().await;
    assert_eq!(restored, vec![1, 1, 1, 2, 2, 2, 2, 1, 2]);
    assert_eq!(same, ledger);
}

#[tokio::test]
async fn payroll_snapshot_boundaries_retries_reprint_and_denials() {
    let (c, _dir, _, db) = Client::fixture().await;
    let staff = |name: &str, cnic: &str, joined: &str, base: i64, status: &str| {
        json!({"name":name,"phone":"000","cnic":cnic,"designation":"Demo","address":"Test",
            "joined_on":joined,"base_paisa":base,"status":status})
    };
    let month_end = c
        .post(
            "staff",
            staff("Month end", "0000000000010", "2024-02-29", 100001, "active"),
            201,
        )
        .await;
    c.post(
        "staff",
        staff("Next month", "0000000000011", "2024-03-01", 50000, "active"),
        201,
    )
    .await;
    c.post(
        "staff",
        staff("On leave", "0000000000012", "2024-01-15", 70000, "on_leave"),
        201,
    )
    .await;
    let cash = c.get("payment-accounts", 200).await[0].clone();
    let feb = json!({"month":"2024-02","account_id":key(&cash)});
    let viewer = c.restricted(&[("hr", "view")]).await;
    let blocked = c.restricted(&[("hr", "none")]).await;
    viewer.post("payroll-runs", feb.clone(), 403).await;
    // A retried create returns the first draft; nothing is snapshotted twice.
    let k = id();
    let (status, created) = c.keyed("payroll-runs", &feb, &k).await;
    assert_eq!(status, 201);
    assert_eq!(
        c.keyed("payroll-runs", &feb, &k).await.1["data"],
        created["data"]
    );
    c.post("payroll-runs", feb.clone(), 409).await;
    assert_eq!(count(&db, "SELECT count(*) FROM payroll_runs").await, 1);
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM audit_logs WHERE reason='salary snapshot'"
        )
        .await,
        2
    );
    let run = &created["data"];
    let path = format!("payroll-runs/{}", key(run));
    let marks = json!({"month":"2024-02","entries":[{"staff_id":key(&month_end),"work_date":"2024-02-29","status":"absent"}]});
    c.send("PUT", "attendance", marks.clone(), "", 200).await;
    // Month boundary: joined on the last day of February is paid for February, March joiners are not.
    let items = c.get(&format!("{path}/items"), 200).await;
    let names: Vec<_> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Month end", "On leave"]);
    let item = items
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["name"] == "Month end")
        .unwrap();
    assert_eq!(item["absent_days"], 1);
    assert_eq!(item["half_days"], 0);
    assert_eq!(item["possible_partial_month"], true);
    assert_eq!(item["net_paisa"], 100001);
    let url = format!("payroll-items/{}", key(item));
    let change = json!({"allowance_paisa":99,"deduction_paisa":0,"advance_paisa":0});
    viewer.get(&format!("{path}/items"), 200).await;
    viewer
        .send("PATCH", &url, change.clone(), rev(item), 403)
        .await;
    blocked.get(&format!("{path}/items"), 403).await;
    blocked
        .post(
            "outputs/payroll-sheet",
            json!({"id":key(run),"format":"a4"}),
            403,
        )
        .await;
    let adjusted = c.send("PATCH", &url, change, rev(item), 200).await;
    assert_eq!(adjusted["net_paisa"], 100100);
    let draft = c.get(&path, 200).await;
    let yes = json!({"confirmation":true});
    viewer
        .send(
            "POST",
            &format!("{path}/approve"),
            yes.clone(),
            rev(&draft),
            403,
        )
        .await;
    c.send("POST", &format!("{path}/approve"), yes, rev(&draft), 200)
        .await;
    let voucher = &c.get("vouchers", 200).await[0];
    assert_eq!(voucher["amount_paisa"], 170100);
    let mut attempt = marks;
    attempt["entries"][0]["status"] = json!("present");
    viewer
        .send("PUT", "attendance", attempt.clone(), "", 403)
        .await;
    c.send("PUT", "attendance", attempt, "", 409).await;
    assert_eq!(
        c.get("attendance?month=2024-02", 200).await[0]["status"],
        "absent"
    );
    // Posting date follows approval, not the payroll month (current rule).
    assert_eq!(voucher["posted_on"], day(0));
    let sheet = || async {
        c.post(
            "outputs/payroll-sheet",
            json!({"id":key(run),"format":"a4"}),
            200,
        )
        .await["sections"][0]
            .clone()
    };
    let printed = sheet().await;
    // No em-dash; the month in words; the current-details fact moves to a footnote (D10).
    assert_eq!(printed["title"], "Payroll sheet, February 2024, approved");
    let whole = c
        .post(
            "outputs/payroll-sheet",
            json!({"id":key(run),"format":"a4"}),
            200,
        )
        .await;
    assert_eq!(
        whole["notes"],
        json!(["Names and staff codes are as they are in staff records today."])
    );
    assert_eq!(printed["totals_paisa"]["Net pay"], 170100);
    let row = |s: &Value| {
        s["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r[0] == month_end["staff_code"])
            .unwrap()
            .clone()
    };
    assert_eq!(
        row(&printed),
        json!([
            month_end["staff_code"],
            "Month end",
            "1,000.01",
            "0.99",
            "0.00",
            "0.00",
            "1,001.00"
        ])
    );
    // Editing the staff record later never changes the approved amounts or the code on reprint.
    c.send(
        "PATCH",
        &format!("staff/{}", key(&month_end)),
        json!({"name":"Renamed","base_paisa":999999,"reason":"Synthetic edit"}),
        rev(&month_end),
        200,
    )
    .await;
    let reprinted = sheet().await;
    assert_eq!(reprinted["totals_paisa"], printed["totals_paisa"]);
    let again = row(&reprinted);
    assert_eq!(
        again.as_array().unwrap()[2..],
        row(&printed).as_array().unwrap()[2..]
    );
    // The name is read from the current staff record (a snapshot of names needs an owner decision).
    assert_eq!(again[1], "Renamed");
    let voided = c
        .send(
            "POST",
            &format!("vouchers/{}/void", key(voucher)),
            json!({"reason":"Synthetic"}),
            rev(voucher),
            409,
        )
        .await;
    assert!(voided.is_null());
    // March snapshots the new pay and includes the March joiner.
    let march = c
        .post(
            "payroll-runs",
            json!({"month":"2024-03","account_id":key(&cash)}),
            201,
        )
        .await;
    let items = c
        .get(&format!("payroll-runs/{}/items", key(&march)), 200)
        .await;
    let mut bases: Vec<_> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["base_paisa"].as_i64().unwrap())
        .collect();
    bases.sort();
    assert_eq!(bases, [50000, 70000, 999999]);
}

#[tokio::test]
async fn zakat_eligibility_unposted_aid_overdraft_and_reversal_stay_visible() {
    let (c, _dir, p, _) = Client::fixture().await;
    let eligible = c
        .child(&p, "Eligible Child", household("zakat_eligible"), json!({}))
        .await;
    let sustaining = c
        .child(
            &p,
            "Sustaining Child",
            household("self_sustaining"),
            json!({}),
        )
        .await;
    let cash = c.get("payment-accounts", 200).await[0].clone();
    let today = day(0);
    let month = &today[..7];
    let aid = |child: &str| {
        let mut v = payment(child, key(&cash));
        v["paid_on"] = json!(today);
        v
    };
    // Known eligible, unconfirmed (partial) and known self-sustaining households: Zakat aid is
    // recorded for each; outside an eligible household only with a reason (0.1.8, audited).
    for child in [p.as_str(), key(&sustaining)] {
        let mut bare = aid(child);
        bare["zakat_reason"] = Value::Null;
        c.post("aid", bare, 409).await;
    }
    let mut bare = aid(key(&eligible));
    bare["zakat_reason"] = Value::Null;
    c.post("aid", bare, 201).await;
    for child in [p.as_str(), key(&sustaining)] {
        c.post("aid", aid(child), 201).await;
    }
    // Unknown eligibility: a user without household access sees no household and can still record.
    let clerk = c.restricted(&[("registration", "none")]).await;
    assert!(clerk.get(&format!("patients/{p}"), 200).await["family"].is_null());
    clerk.post("aid", aid(&p), 201).await;
    // Unposted aid stays out of the ledger and balances but is listed in the assistance report.
    let mut off = aid(key(&eligible));
    off["auto_post"] = json!(false);
    off["amount_paisa"] = json!(500);
    assert!(c.post("aid", off, 201).await["voucher_no"].is_null());
    let zakat_cash = |rows: Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .find(|b| b["account_id"] == cash["id"] && b["fund"] == "zakat")
            .unwrap()["balance_paisa"]
            .clone()
    };
    let report = |name: &'static str| {
        let c = &c;
        async move { c.get(&format!("reports/{name}?month={month}"), 200).await }
    };
    // Overdraft: no Zakat income, so the balance is negative, allowed and visible.
    assert_eq!(zakat_cash(c.get("balances", 200).await), -49380);
    assert_eq!(
        c.get("dashboard", 200).await["finance_paisa"]["Zakat Balance (PKR)"],
        -49380
    );
    // Review loop 2 #9: Reports reads only the money, with the same figures.
    let money = c.get("dashboard/money", 200).await;
    assert_eq!(money["finance_paisa"]["Zakat Balance (PKR)"], -49380);
    assert!(money["demand"].is_null() && money["active"].is_null());
    assert_eq!(
        report("utilization").await["totals_paisa"]["Expense"],
        49380
    );
    assert_eq!(report("ledger").await["rows"].as_array().unwrap().len(), 4);
    assert_eq!(
        report("assistance").await["rows"].as_array().unwrap().len(),
        5
    );
    // Reversal: voiding one posted aid voucher returns its amount and drops the aid from the report.
    let voucher = c.get("vouchers", 200).await[0].clone();
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(&voucher)),
        json!({"reason":"Synthetic reversal"}),
        rev(&voucher),
        200,
    )
    .await;
    assert_eq!(zakat_cash(c.get("balances", 200).await), -37035);
    assert_eq!(
        c.get("dashboard", 200).await["finance_paisa"]["Zakat Balance (PKR)"],
        -37035
    );
    let utilization = report("utilization").await;
    assert_eq!(utilization["totals_paisa"]["Expense"], 37035);
    assert_eq!(
        report("assistance").await["rows"].as_array().unwrap().len(),
        4
    );
    // Existing restrictions still apply: no Zakat transfer beyond the Zakat balance.
    let bank = c
        .post("accounts", json!({"name":"Zakat bank","kind":"bank"}), 201)
        .await;
    c.post("accounting/transfers", json!({"transfer_date":today,"from_account_id":key(&cash),"to_account_id":key(&bank),"fund_type":"zakat","amount_pkr":"1.00"}), 422).await;
    // A4 and CSV carry the same rows and signed amounts as the screen.
    let a4 = c
        .post(
            "outputs/report",
            json!({"format":"a4","id":"utilization","filters":{"month":month}}),
            200,
        )
        .await["sections"][0]
        .clone();
    assert_eq!(a4, utilization);
    let text = thalas::modules::dashboard::service::csv(&serde_json::from_value(a4).unwrap());
    let cells: i64 = text
        .lines()
        .skip(1)
        .map(|l| paisa(l.rsplit(',').next().unwrap().trim_matches('"')))
        .sum();
    assert_eq!(cells, 37035);
}

#[tokio::test]
async fn dashboard_and_report_totals_match_an_independent_integer_paisa_sum() {
    let (c, _dir, p, db) = Client::fixture().await;
    let cash = c.get("payment-accounts", 200).await[0].clone();
    let bank = c
        .post("accounts", json!({"name":"Exact bank","kind":"bank"}), 201)
        .await;
    let donor = c
        .post(
            "financial-donors",
            json!({"kind":"one_time","name":"Synthetic","pledge_paisa":0}),
            201,
        )
        .await;
    let today = day(0);
    let month = &today[..7];
    let (cash_id, bank_id) = (key(&cash).to_string(), key(&bank).to_string());
    // Income: single paisa, rounding boundaries and the largest accepted entry.
    let income = [
        (1i64, "general", &cash_id),
        (99, "general", &bank_id),
        (100, "zakat", &cash_id),
        (101, "sadaqah", &bank_id),
        (29, "general", &cash_id),
        (1_000_000_000_000, "general", &bank_id),
        (999_999_999_999, "zakat", &bank_id),
    ];
    for (amount, fund, account) in income {
        c.post("donations", json!({"donor_id":key(&donor),"fund":fund,"amount_paisa":amount,"account_id":account,"method":if account == &cash_id {"cash"} else {"bank_transfer"},"received_on":today}), 201).await;
    }
    let cats = c.get("expense-categories", 200).await;
    let utilities = by(&cats, "name", "Utilities")["id"].clone();
    // Expenses: one paisa from a fund with no money (balance -0.01), fractions and a large bill.
    let expenses = [
        (1i64, "sadaqah", &cash_id),
        (5, "general", &cash_id),
        (10, "general", &bank_id),
        (20, "general", &bank_id),
        (999_999_999_999, "general", &bank_id),
    ];
    for (amount, fund, account) in expenses {
        c.post("vouchers", json!({"posted_on":today,"amount_paisa":amount,"fund":fund,"payee":"Synthetic","account_id":account,"category_id":utilities}), 201).await;
    }
    let mut support = payment(&p, &cash_id);
    support["paid_on"] = json!(today);
    c.post("aid", support, 201).await;
    // Independent sums in i128 from what was posted.
    let mut net = std::collections::BTreeMap::<(String, String), i128>::new();
    for (amount, fund, account) in income {
        *net.entry((account.clone(), fund.into())).or_default() += amount as i128;
    }
    for (amount, fund, account) in expenses.into_iter().chain([(12345, "zakat", &cash_id)]) {
        *net.entry((account.clone(), fund.into())).or_default() -= amount as i128;
    }
    let income_total: i128 = income.iter().map(|x| x.0 as i128).sum();
    let expense_total: i128 = expenses.iter().map(|x| x.0 as i128).sum::<i128>() + 12345;
    let fund_total = |fund: &str| -> i128 {
        net.iter()
            .filter(|((_, f), _)| f == fund)
            .map(|(_, v)| v)
            .sum()
    };
    assert_eq!(net[&(cash_id.clone(), "sadaqah".into())], -1);
    let n = |v: &Value| v.as_i64().unwrap() as i128;
    // Dashboard KPIs.
    let kpi = c.get(&format!("dashboard?month={month}"), 200).await["finance_paisa"].clone();
    assert_eq!(n(&kpi["Donations (PKR)"]), income_total);
    assert_eq!(n(&kpi["Expenses (PKR)"]), expense_total);
    for fund in ["general", "zakat", "sadaqah"] {
        let mut title = fund.to_string();
        title[..1].make_ascii_uppercase();
        assert_eq!(
            n(&kpi[format!("{title} Balance (PKR)")]),
            fund_total(fund),
            "{fund}"
        );
    }
    // Wallet: every account and fund balance.
    for b in c.get("balances", 200).await.as_array().unwrap() {
        let k = (
            b["account_id"].as_str().unwrap().to_string(),
            b["fund"].as_str().unwrap().to_string(),
        );
        assert_eq!(
            n(&b["balance_paisa"]),
            net.get(&k).copied().unwrap_or(0),
            "{k:?}"
        );
    }
    let get = |name: &'static str| {
        let c = &c;
        async move { c.get(&format!("reports/{name}?month={month}"), 200).await }
    };
    let column = |r: &Value, i: usize| -> i128 {
        r["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| paisa(x[i].as_str().unwrap()) as i128)
            .sum()
    };
    let ie = get("income-expense").await;
    assert_eq!(
        (column(&ie, 2), column(&ie, 3), column(&ie, 4)),
        (income_total, expense_total, income_total - expense_total)
    );
    assert_eq!(n(&ie["totals_paisa"]["Income"]), income_total);
    assert_eq!(n(&ie["totals_paisa"]["Expense"]), expense_total);
    assert_eq!(n(&ie["totals_paisa"]["Net"]), income_total - expense_total);
    let minus = ie["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r[1] == "sadaqah" && r[0] == cash["name"])
        .unwrap();
    assert_eq!(minus[4], "-0.01");
    let categories = get("categories").await;
    assert_eq!(column(&categories, 2), expense_total);
    assert_eq!(n(&categories["totals_paisa"]["Expense"]), expense_total);
    let utilization = get("utilization").await;
    assert_eq!(column(&utilization, 7), 12345);
    let ledger = get("ledger").await;
    let signed: i128 = ledger["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            let v = paisa(r[7].as_str().unwrap()) as i128;
            if r[4] == "income" {
                v
            } else {
                -v
            }
        })
        .sum();
    assert_eq!(signed, income_total - expense_total);
    assert_eq!(
        n(&ledger["totals_paisa"]["Net"]),
        income_total - expense_total
    );
    // A4 prints the same report, and the CSV cells hold the same amounts with negatives unguarded.
    for (name, r) in [
        ("income-expense", &ie),
        ("categories", &categories),
        ("utilization", &utilization),
        ("ledger", &ledger),
    ] {
        let a4 = c
            .post(
                "outputs/report",
                json!({"format":"a4","id":name,"filters":{"month":month}}),
                200,
            )
            .await["sections"][0]
            .clone();
        assert_eq!(&a4, r, "{name}");
        let text = thalas::modules::dashboard::service::csv(&serde_json::from_value(a4).unwrap());
        for row in r["rows"].as_array().unwrap() {
            let line = row
                .as_array()
                .unwrap()
                .iter()
                .map(|v| format!("\"{}\"", v.as_str().unwrap()))
                .collect::<Vec<_>>()
                .join(",");
            assert!(text.contains(&line), "{name}: {line}");
        }
    }
    // Totals a client cannot hold exactly are refused instead of rounded, and sums never wrap.
    let user: String = sqlx::query_scalar("SELECT id FROM users LIMIT 1")
        .fetch_one(&db)
        .await
        .unwrap();
    let legacy = |amount: i64, n: &str| {
        sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa) VALUES(?1,?2,?2,?3,?4,?5,'income',?6,'general',?7)")
            .bind(id()).bind("2026-01-01T00:00:00.000000Z").bind(user.clone()).bind(n.to_string()).bind(today.clone()).bind(cash_id.clone()).bind(amount)
            .execute(&db)
    };
    // Exactly the largest exact total is still reported; one paisa more is refused.
    let top = thalas::modules::accounting::service::SAFE_PAISA as i128;
    legacy((top - income_total) as i64, "LEGACY-1")
        .await
        .unwrap();
    let edge = c.get(&format!("reports/ledger?month={month}"), 200).await;
    assert_eq!(n(&edge["totals_paisa"]["Income"]), top);
    legacy(1, "LEGACY-0").await.unwrap();
    c.get(&format!("reports/ledger?month={month}"), 422).await;
    c.get(&format!("dashboard?month={month}"), 422).await;
    legacy(i64::MAX, "LEGACY-2").await.unwrap();
    c.get(&format!("reports/income-expense?month={month}"), 422)
        .await;
}

#[tokio::test]
async fn csv_saves_check_access_widths_and_never_leave_partial_files() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("csv");
    std::fs::create_dir(&out).unwrap();
    let db = db::memory().await.unwrap();
    let mut s = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    s.qa_csv_dir = Some(out.clone());
    let mut c = Client {
        setup: s.setup.clone(),
        router: thalas::router(s, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"staff","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    c.token = c
        .post(
            "auth/login",
            json!({"username":"staff","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    let listing = || {
        let mut names: Vec<String> = std::fs::read_dir(&out)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    };
    let audits = || {
        count(
            &db,
            "SELECT count(*) FROM audit_logs WHERE reason='CSV export requested'",
        )
    };
    let columns = json!(["source_ref", "name", "phone", "cnic", "amount", "notes"]);
    let report = |title: &str, rows: Value| json!({"title": title, "columns": columns, "rows": rows, "totals_paisa": {}});
    let rows = json!([
        [
            "saved-1",
            "علی خان",
            "03001234567",
            "1234512345671",
            "-12.50",
            "Line one\nline two"
        ],
        [
            "saved-2",
            "=1+1",
            "+923001234567",
            "0000000000000",
            "-1,234.00",
            "\tTabbed"
        ],
        [
            "saved-3",
            "@cmd",
            "'quoted",
            "-2+3",
            "O'Brien \"Bhai\"",
            " =HYPERLINK(\"x\")"
        ]
    ]);
    assert_eq!(
        c.post("csv/medicines", report("medicines", rows.clone()), 200)
            .await,
        "medicines.csv"
    );
    let text = std::fs::read_to_string(out.join("medicines.csv")).unwrap();
    assert!(text.starts_with("\u{feff}\"source_ref\",\"name\""));
    for cell in [
        "\"علی خان\"",
        "\"03001234567\"",
        "\"1234512345671\"",
        "\"0000000000000\"",
        "\"-12.50\"",
        "\"-1,234.00\"",
        "\"Line one\nline two\"",
        "\"'=1+1\"",
        "\"'+923001234567\"",
        "\"'\tTabbed\"",
        "\"'@cmd\"",
        "\"''quoted\"",
        "\"'-2+3\"",
        "\"O'Brien \"\"Bhai\"\"\"",
        "\"' =HYPERLINK(\"\"x\"\")\"",
    ] {
        assert!(text.contains(cell), "{cell} in {text}");
    }
    assert_eq!(text.matches("\r\n").count(), 4);
    assert_eq!(audits().await, 1);

    // Refused requests write no file and no audit entry.
    let before = listing();
    for (title, bad_rows) in [
        ("medicines-short", json!([["saved-1", "only two"]])),
        ("../escape", rows.clone()),
        ("with space", rows.clone()),
        ("", rows.clone()),
        (&"x".repeat(61)[..], rows.clone()),
    ] {
        c.post("csv/medicines", report(title, bad_rows), 400).await;
    }
    c.post(
        "csv/medicines",
        json!({"title":"empty","columns":[],"rows":[],"totals_paisa":{}}),
        400,
    )
    .await;
    assert_eq!(listing(), before);
    assert_eq!(audits().await, 1);

    // Access: no grant is refused, a view grant may export its own module only.
    let none = c.restricted(&[("medicines", "none")]).await;
    none.post("csv/medicines", report("denied", rows.clone()), 403)
        .await;
    let viewer = c
        .restricted(&[("medicines", "view"), ("accounting", "none")])
        .await;
    viewer
        .post("csv/accounting", report("denied", rows.clone()), 403)
        .await;
    assert_eq!(listing(), before);
    assert_eq!(audits().await, 1);
    viewer
        .post("csv/medicines", report("viewer", rows.clone()), 200)
        .await;
    assert_eq!(audits().await, 2);

    // A failed write leaves the earlier file intact and no temporary file behind.
    std::fs::create_dir(out.join("blocked.csv")).unwrap();
    let failed = c
        .send(
            "POST",
            "csv/medicines",
            report("blocked", rows.clone()),
            "",
            500,
        )
        .await;
    assert!(failed.is_null());
    let mut expected = before.clone();
    expected.extend(["blocked.csv".to_string(), "viewer.csv".to_string()]);
    expected.sort();
    assert_eq!(listing(), expected);
    assert!(out.join("blocked.csv").is_dir());
    assert_eq!(
        std::fs::read_to_string(out.join("medicines.csv")).unwrap(),
        text
    );
}

// ---- 0.1.7: safety and backend rules ----

impl Client {
    /// Any request, returning the status and the error code (empty on success) and the body.
    async fn call(
        &self,
        method: &str,
        path: &str,
        data: Value,
        revision: &str,
    ) -> (u16, String, Value) {
        let req = Request::builder()
            .uri(format!("/api/v1/{path}"))
            .method(method)
            .header("host", "localhost")
            .header("authorization", format!("Bearer {}", self.token))
            .header("idempotency-key", id())
            .header("if-match", revision)
            .header("content-type", "application/json")
            .body(Body::from(if data.is_null() {
                String::new()
            } else {
                data.to_string()
            }))
            .unwrap();
        let r = self.router.clone().oneshot(req).await.unwrap();
        let code = r.status().as_u16();
        let body: Value =
            serde_json::from_slice(&to_bytes(r.into_body(), 10_000_000).await.unwrap())
                .unwrap_or(Value::Null);
        (
            code,
            body["error"]["code"].as_str().unwrap_or("").to_string(),
            body,
        )
    }
    async fn staff_member(&self, name: &str, cnic: &str, joined: &str, status: &str) -> Value {
        self.post("staff", json!({"name":name,"phone":"000","cnic":cnic,"designation":"Demo","address":"Test","joined_on":joined,"base_paisa":100000,"status":status}), 201).await
    }
}

#[tokio::test]
async fn deferred_donor_donations_are_refused_on_donate_and_edit() {
    let (c, _dir, p, db) = Client::fixture().await;
    for kind in ["temporarily_deferred", "permanently_deferred"] {
        let d = c.donor(&p, "A+").await;
        assert!(d["eligibility_note"].is_null());
        let status = format!("blood-donors/{}/status", key(&d));
        let off = c
            .send(
                "POST",
                &status,
                json!({"status":kind,"reason":"Synthetic deferral"}),
                rev(&d),
                200,
            )
            .await;
        let note = if kind.starts_with("temporarily") {
            "Temporarily deferred"
        } else {
            "Permanently deferred"
        };
        assert_eq!(off["eligibility_note"], note);
        let gift = json!({"donor_id":key(&d),"donated_on":day(-1)});
        let (code, error, _) = c.call("POST", "blood-donations", gift.clone(), "").await;
        assert_eq!((code, error.as_str()), (409, "DONOR_DEFERRED"));
        // Editing in a newer last donation logs a donation, so it is refused too.
        let (code, error, _) = c
            .call(
                "PATCH",
                &format!("blood-donors/{}", key(&d)),
                json!({"last_donation_date":day(-2),"reason":"Synthetic entry"}),
                rev(&off),
            )
            .await;
        assert_eq!((code, error.as_str()), (409, "DONOR_DEFERRED"));
        // Rollback: no donation, no donation audit and the donor is unchanged.
        assert_eq!(
            count(
                &db,
                &format!(
                    "SELECT count(*) FROM blood_donations WHERE donor_id='{}'",
                    key(&d)
                )
            )
            .await,
            0
        );
        assert_eq!(count(&db, &format!("SELECT count(*) FROM audit_logs WHERE record_id='{}' AND reason='Synthetic entry'", key(&d))).await, 0);
        assert_eq!(c.get(&format!("blood-donors/{}", key(&d)), 200).await, off);
        // Editing other details of a deferred donor still works.
        c.send(
            "PATCH",
            &format!("blood-donors/{}", key(&d)),
            json!({"name":"Renamed donor","reason":"Spelling"}),
            rev(&off),
            200,
        )
        .await;
    }
    // An eligible donor is accepted; a manager without blood donor edit access is refused first.
    let ok = c.donor(&p, "B+").await;
    let viewer = c.restricted(&[("blood_donors", "view")]).await;
    viewer
        .post(
            "blood-donations",
            json!({"donor_id":key(&ok),"donated_on":day(-1)}),
            403,
        )
        .await;
    c.post(
        "blood-donations",
        json!({"donor_id":key(&ok),"donated_on":day(-1)}),
        201,
    )
    .await;
    // Boundary date: the donation date may be today but not tomorrow.
    let other = c.donor(&p, "O+").await;
    c.post(
        "blood-donations",
        json!({"donor_id":key(&other),"donated_on":day(1)}),
        400,
    )
    .await;
    c.post(
        "blood-donations",
        json!({"donor_id":key(&other),"donated_on":day(0)}),
        201,
    )
    .await;
}

#[tokio::test]
async fn cancel_booking_releases_donor_and_leaves_alerts_and_demand() {
    let (c, _dir, p, db) = Client::fixture().await;
    let reasons = c.get("transfusion-cancel-reasons", 200).await;
    assert_eq!(reasons.as_array().unwrap().len(), 4);
    assert_eq!(reasons[3]["note_required"], true);
    let d = c.donor(&p, "A+").await;
    let booking = c
        .post(
            "transfusions",
            json!({"patient_id":p,"due_on":day(-1)}),
            201,
        )
        .await;
    assert_eq!(c.reserve(key(&booking), rev(&booking), key(&d)).await, 200);
    let open = c.get(&format!("patients/{p}/open-booking"), 200).await;
    assert_eq!(open["id"], booking["id"]);
    assert_eq!(open["arrangement_status"], "donor_committed");
    assert!(c
        .get("alerts", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["source"]["id"] == booking["id"]));
    let url = format!("transfusions/{}/cancel", key(&booking));
    // Reason required; "other" needs words; unknown codes refused; stale revision refused.
    c.send("POST", &url, json!({"reason":"lost"}), rev(&open), 400)
        .await;
    c.send("POST", &url, json!({"reason":"other"}), rev(&open), 400)
        .await;
    c.send(
        "POST",
        &url,
        json!({"reason":"other","note":"   "}),
        rev(&open),
        400,
    )
    .await;
    c.send(
        "POST",
        &url,
        json!({"reason":"booked_by_mistake"}),
        "old",
        412,
    )
    .await;
    let clerk = c.restricted(&[("transfusions", "view")]).await;
    clerk
        .send(
            "POST",
            &url,
            json!({"reason":"booked_by_mistake"}),
            rev(&open),
            403,
        )
        .await;
    let done = c
        .send(
            "POST",
            &url,
            json!({"reason":"booked_by_mistake"}),
            rev(&open),
            200,
        )
        .await;
    assert_eq!(done["cancel_reason"], "Booked by mistake");
    assert!(done["cancelled_at"].is_string());
    assert!(done["assigned_donor_id"].is_null());
    // History kept, open booking gone, donor free, alerts and demand no longer list it.
    assert_eq!(
        c.get("transfusions", 200).await.as_array().unwrap().len(),
        1
    );
    assert!(c
        .get(&format!("patients/{p}/open-booking"), 200)
        .await
        .is_null());
    assert!(c.get(&format!("blood-donors/{}", key(&d)), 200).await["reserved"].is_null());
    assert!(!c
        .get("alerts", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["source"]["id"] == booking["id"]));
    assert_eq!(c.get("demand", 200).await[0]["overdue"], 0);
    assert!(c.get(&format!("patients/{p}"), 200).await["next_due"].is_null());
    assert_eq!(count(&db, "SELECT count(*) FROM audit_logs WHERE action='STATUS_CHANGE' AND reason='Booking cancelled: Booked by mistake'").await, 1);
    // Cannot cancel twice, complete or edit a cancelled booking; a new booking is allowed.
    c.send(
        "POST",
        &url,
        json!({"reason":"booked_by_mistake"}),
        rev(&done),
        409,
    )
    .await;
    let visit = json!({"performed_on":day(0),"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none"});
    c.send(
        "POST",
        &format!("transfusions/{}/complete", key(&booking)),
        visit.clone(),
        rev(&done),
        409,
    )
    .await;
    c.send(
        "PATCH",
        &format!("transfusions/{}", key(&booking)),
        json!({"due_on":day(3),"reason":"x"}),
        rev(&done),
        409,
    )
    .await;
    let next = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(5)}), 201)
        .await;
    // A performed visit cannot be cancelled.
    let performed = c
        .send(
            "POST",
            &format!("transfusions/{}/complete", key(&next)),
            visit,
            rev(&next),
            200,
        )
        .await;
    c.send(
        "POST",
        &format!("transfusions/{}/cancel", key(&next)),
        json!({"reason":"other","note":"Synthetic"}),
        rev(&performed),
        409,
    )
    .await;
}

#[tokio::test]
async fn record_visit_linked_to_open_booking_closes_it_once() {
    let (c, _dir, p, _) = Client::fixture().await;
    let booking = c
        .post(
            "transfusions",
            json!({"patient_id":p,"due_on":"2024-02-10"}),
            201,
        )
        .await;
    let open = c.get(&format!("patients/{p}/open-booking"), 200).await;
    let visit = json!({"performed_on":"2024-02-12","facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none"});
    let done = c
        .send(
            "POST",
            &format!("transfusions/{}/complete", key(&open)),
            visit,
            rev(&open),
            200,
        )
        .await;
    assert_eq!(done["id"], booking["id"]);
    assert!(c
        .get(&format!("patients/{p}/open-booking"), 200)
        .await
        .is_null());
    let report = c
        .get("reports/monthly-transfusions?month=2024-02", 200)
        .await;
    assert_eq!(report["rows"].as_array().unwrap().len(), 1);
    assert_eq!(
        c.get("transfusions", 200).await.as_array().unwrap().len(),
        1
    );
}

#[tokio::test]
async fn undo_salary_approval_unlocks_attendance_and_keeps_the_voucher() {
    let (c, _dir, _, db) = Client::fixture().await;
    let m = c
        .staff_member("Demo staff", "0000000000000", "2024-01-01", "active")
        .await;
    let mark = |status: &str| json!({"month":"2024-02","entries":[{"staff_id":key(&m),"work_date":"2024-02-05","status":status}]});
    c.send("PUT", "attendance", mark("half_day"), "", 200).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let run = c
        .post(
            "payroll-runs",
            json!({"month":"2024-02","account_id":key(cash)}),
            201,
        )
        .await;
    let path = format!("payroll-runs/{}", key(&run));
    let item = &c.get(&format!("{path}/items"), 200).await[0];
    assert_eq!(
        (item["absent_days"].as_i64(), item["half_days"].as_i64()),
        (Some(0), Some(1))
    );
    let posted = c
        .send(
            "POST",
            &format!("{path}/approve"),
            json!({"confirmation":true}),
            rev(&run),
            200,
        )
        .await;
    let (code, error, body) = c.call("PUT", "attendance", mark("present"), "").await;
    assert_eq!((code, error.as_str()), (409, "ATTENDANCE_LOCKED"));
    assert_eq!(
        body["error"]["message"],
        "Salary for February 2024 is approved. Undo it to change attendance."
    );
    let summary = c.get("attendance/summary?month=2024-02", 200).await;
    assert_eq!(summary["locked"], true);
    assert_eq!(
        summary["lock_message"],
        "Salary for February 2024 is approved. Undo it to change attendance."
    );
    let undo = format!("{path}/undo");
    // Super Admin only (D4), reason required, revision checked.
    let manager = c
        .restricted(&[("hr", "full_void"), ("accounting", "full_void")])
        .await;
    manager
        .send(
            "POST",
            &undo,
            json!({"reason":"Wrong month"}),
            rev(&posted),
            403,
        )
        .await;
    c.send("POST", &undo, json!({"reason":"  "}), rev(&posted), 400)
        .await;
    c.send("POST", &undo, json!({"reason":"Wrong month"}), "old", 412)
        .await;
    let undone = c
        .send(
            "POST",
            &undo,
            json!({"reason":"Wrong deduction"}),
            rev(&posted),
            200,
        )
        .await;
    assert_eq!(undone["voided"], true);
    // The run leaves the list; attendance unlocks; a new draft for the month is allowed.
    assert_eq!(c.get("payroll-runs", 200).await, json!([]));
    c.get(&path, 404).await;
    c.send("POST", &undo, json!({"reason":"Again"}), rev(&undone), 404)
        .await;
    assert_eq!(
        c.get("attendance/summary?month=2024-02", 200).await["locked"],
        false
    );
    c.send("PUT", "attendance", mark("present"), "", 200).await;
    let again = c
        .post(
            "payroll-runs",
            json!({"month":"2024-02","account_id":key(cash)}),
            201,
        )
        .await;
    c.send(
        "POST",
        &format!("payroll-runs/{}/approve", key(&again)),
        json!({"confirmation":true}),
        rev(&again),
        200,
    )
    .await;
    // The original voucher stays with an appended void; the new approval posts its own voucher.
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM accounting_vouchers WHERE payroll_id IS NOT NULL"
        )
        .await,
        2
    );
    assert_eq!(count(&db, "SELECT count(*) FROM voucher_voids WHERE reason='Salary approval undone: Wrong deduction'").await, 1);
    assert_eq!(count(&db, "SELECT count(*) FROM payroll_runs WHERE deleted_at IS NOT NULL AND delete_reason='Wrong deduction'").await, 1);
    assert_eq!(count(&db, "SELECT count(*) FROM audit_logs WHERE action='STATUS_CHANGE' AND reason='Salary approval undone: Wrong deduction'").await, 1);
    // The cash book void route still refuses payroll vouchers.
    let voucher = c
        .get("vouchers", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .find(|v| {
            v["void_reason"].is_null()
                && v["payee"]
                    .as_str()
                    .is_some_and(|p| p.starts_with("Payroll"))
        })
        .unwrap()
        .clone();
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(&voucher)),
        json!({"reason":"x"}),
        rev(&voucher),
        409,
    )
    .await;
}

#[tokio::test]
async fn attendance_summary_counts_holidays_weekly_off_and_unmarked_days() {
    let (c, _dir, _, _) = Client::fixture().await;
    let full = c
        .staff_member("Full month", "0000000000001", "2024-01-01", "active")
        .await;
    let joiner = c
        .staff_member("Mid month", "0000000000002", "2024-02-15", "active")
        .await;
    let leaver = c
        .staff_member("Leaver", "0000000000003", "2023-01-01", "resigned")
        .await;
    c.staff_member("Gone", "0000000000004", "2023-01-01", "resigned")
        .await;
    c.staff_member("Later", "0000000000005", "2024-03-02", "active")
        .await;
    let mut entries = vec![];
    for (s, d, st) in [
        (&full, "01", "present"),
        (&full, "02", "half_day"),
        (&full, "04", "weekly_off"),
        (&full, "05", "public_holiday"),
        (&full, "06", "absent"),
        (&full, "07", "paid_leave"),
        (&joiner, "15", "present"),
        (&leaver, "01", "present"),
        (&leaver, "10", "absent"),
    ] {
        entries.push(json!({"staff_id":key(s),"work_date":format!("2024-02-{d}"),"status":st}));
    }
    c.send(
        "PUT",
        "attendance",
        json!({"month":"2024-02","entries":entries}),
        "",
        200,
    )
    .await;
    c.send("PUT", "attendance", json!({"month":"2024-02","entries":[{"staff_id":key(&full),"work_date":"2024-02-08","status":"holiday"}]}), "", 400).await;
    let s = c.get("attendance/summary?month=2024-02", 200).await;
    assert_eq!(s["weekly_off_day"], "sunday");
    let rows = s["rows"].as_array().unwrap();
    assert_eq!(
        rows.len(),
        3,
        "resigned with no marks and later joiners are left out"
    );
    let row = |name: &str| rows.iter().find(|r| r["name"] == name).unwrap().clone();
    let f = row("Full month");
    assert_eq!(
        [
            &f["present"],
            &f["absent"],
            &f["paid_leave"],
            &f["half_days"],
            &f["public_holidays"],
            &f["weekly_off"]
        ],
        [
            &json!(1),
            &json!(1),
            &json!(1),
            &json!(1),
            &json!(1),
            &json!(1)
        ]
    );
    // 29 days, 4 Sundays: 25 working days, 5 of them marked.
    assert_eq!(f["unmarked_working_days"], 20);
    let j = row("Mid month");
    assert_eq!(
        (j["from"].as_str(), j["unmarked_working_days"].as_i64()),
        (Some("2024-02-15"), Some(12))
    );
    let l = row("Leaver");
    assert_eq!(
        (l["to"].as_str(), l["unmarked_working_days"].as_i64()),
        (Some("2024-02-10"), Some(7))
    );
    // With no weekly off day (clinic setting D5) the Sundays count as working days.
    let clerk = c.restricted(&[]).await;
    clerk
        .send(
            "PUT",
            "clinic-settings",
            json!({"settings":{"weekly_off":"none"},"reason":"x"}),
            "",
            403,
        )
        .await;
    c.send(
        "PUT",
        "clinic-settings",
        json!({"settings":{"weekly_off":"funday"},"reason":"x"}),
        "",
        400,
    )
    .await;
    c.send(
        "PUT",
        "clinic-settings",
        json!({"settings":{"weekly_off":"none"},"reason":" "}),
        "",
        400,
    )
    .await;
    c.send(
        "PUT",
        "clinic-settings",
        json!({"settings":{"hb_check_low_g_dl":"15","hb_check_high_g_dl":"3"},"reason":"x"}),
        "",
        400,
    )
    .await;
    let set = c.send("PUT", "clinic-settings", json!({"settings":{"weekly_off":"none","slip_reminder":"Bring this slip"},"reason":"Six-day week"}), "", 200).await;
    assert_eq!(
        (
            set["weekly_off"].as_str(),
            set["slip_reminder"].as_str(),
            set["hb_reference_g_dl"].is_null()
        ),
        (Some("none"), Some("Bring this slip"), true)
    );
    assert_eq!(clerk.get("clinic-settings", 200).await, set);
    let s = c.get("attendance/summary?month=2024-02", 200).await;
    let f = s["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Full month")
        .unwrap()
        .clone();
    assert_eq!(f["unmarked_working_days"], 23);
    c.get("attendance/summary?month=2024-13", 400).await;
}

#[tokio::test]
async fn change_donor_moves_the_donation_and_clears_the_mismatch() {
    let (c, _dir, p, db) = Client::fixture().await;
    let (first, second) = (c.donor(&p, "A+").await, c.donor(&p, "A+").await);
    let visit = c.post("transfusions", json!({"patient_id":p,"performed_on":day(-10),"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","actual_donor_id":key(&first)}), 201).await;
    let gift = c
        .post(
            "blood-donations",
            json!({"donor_id":key(&first),"donated_on":day(-10),"transfusion_id":key(&visit)}),
            201,
        )
        .await;
    let url = format!("transfusions/{}", key(&visit));
    let fixed = c
        .send(
            "PATCH",
            &url,
            json!({"actual_donor_id":key(&second),"reason":"Wrong donor picked"}),
            rev(&visit),
            200,
        )
        .await;
    assert_eq!(fixed["donation_mismatch"], true);
    let replace = format!("blood-donations/{}/replace", key(&gift));
    // D11: blood donor full_void (or Super Admin); same donor and empty reason refused.
    let manager = c.restricted(&[("blood_donors", "edit")]).await;
    manager
        .send(
            "POST",
            &replace,
            json!({"donor_id":key(&second),"reason":"Correct donor"}),
            rev(&gift),
            403,
        )
        .await;
    c.send(
        "POST",
        &replace,
        json!({"donor_id":key(&first),"reason":"Correct donor"}),
        rev(&gift),
        400,
    )
    .await;
    c.send(
        "POST",
        &replace,
        json!({"donor_id":key(&second),"reason":" "}),
        rev(&gift),
        400,
    )
    .await;
    c.send(
        "POST",
        &replace,
        json!({"donor_id":key(&second),"reason":"Correct donor"}),
        "old",
        412,
    )
    .await;
    let moved = c
        .send(
            "POST",
            &replace,
            json!({"donor_id":key(&second),"reason":"Correct donor"}),
            rev(&gift),
            200,
        )
        .await;
    assert_eq!(moved["donor_id"], second["id"]);
    assert_eq!(moved["transfusion_id"], visit["id"]);
    assert_eq!(c.get(&url, 200).await["donation_mismatch"], false);
    assert!(
        c.get(&format!("blood-donors/{}", key(&first)), 200).await["last_donation_date"].is_null()
    );
    assert_eq!(
        c.get(&format!("blood-donors/{}", key(&second)), 200).await["last_donation_date"],
        day(-10)
    );
    // History kept: the old row is soft deleted, points at its replacement and is audited.
    assert_eq!(count(&db, &format!("SELECT count(*) FROM blood_donations WHERE id='{}' AND deleted_at IS NOT NULL AND replaced_by='{}' AND replace_reason='Correct donor'", key(&gift), key(&moved))).await, 1);
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM audit_logs WHERE reason LIKE 'Donation moved%'"
        )
        .await,
        4
    );
    c.send(
        "POST",
        &replace,
        json!({"donor_id":key(&first),"reason":"Again"}),
        rev(&gift),
        404,
    )
    .await;
    // Unlinked donation onto a donor who already gave that day: UNIQUE clash returns 409.
    let third = c.donor(&p, "B+").await;
    let a = c
        .post(
            "blood-donations",
            json!({"donor_id":key(&third),"donated_on":day(-30)}),
            201,
        )
        .await;
    c.post(
        "blood-donations",
        json!({"donor_id":key(&first),"donated_on":day(-30)}),
        201,
    )
    .await;
    c.send(
        "POST",
        &format!("blood-donations/{}/replace", key(&a)),
        json!({"donor_id":key(&first),"reason":"Wrong card"}),
        rev(&a),
        409,
    )
    .await;
    // Correcting the actual donor can carry the linked donation in the same call. (Moving it back
    // to a donor whose replaced row has the same date is a UNIQUE clash, so a new donor is used.)
    let fourth = c.donor(&p, "A+").await;
    let latest = c.get(&url, 200).await;
    let carried = c
        .send(
            "PATCH",
            &url,
            json!({"actual_donor_id":key(&fourth),"reason":"Card checked","carry_donation":true}),
            rev(&latest),
            200,
        )
        .await;
    assert_eq!(carried["donation_mismatch"], false);
    assert_eq!(
        c.get(&format!("blood-donors/{}", key(&fourth)), 200).await["last_donation_date"],
        day(-10)
    );
    assert!(
        c.get(&format!("blood-donors/{}", key(&second)), 200).await["last_donation_date"].is_null()
    );
}

#[tokio::test]
async fn last_active_super_admin_is_kept() {
    let (c, _dir, _, _) = Client::fixture().await;
    let me = c.get("users", 200).await[0].clone();
    // The only active Super Admin hears why demoting or turning off their own sign-in is refused.
    for change in [json!({"role":"manager"}), json!({"active":false})] {
        let code = c
            .refused(
                "PATCH",
                &format!("users/{}", key(&me)),
                change,
                rev(&me),
                409,
            )
            .await;
        assert_eq!(code, "LAST_SUPER_ADMIN");
    }
    let other = c
        .post(
            "users",
            json!({"username":"second-admin","password":"synthetic-only-123","role":"super_admin"}),
            201,
        )
        .await;
    // With another active Super Admin left, demoting this one is allowed.
    let demoted = c
        .send(
            "PATCH",
            &format!("users/{}", key(&other)),
            json!({"role":"manager"}),
            rev(&other),
            200,
        )
        .await;
    assert_eq!(demoted["role"], "manager");
}

#[tokio::test]
async fn own_super_admin_role_stays_while_another_admin_exists() {
    let (c, _dir, _, _) = Client::fixture().await;
    let me = c.get("users", 200).await[0].clone();
    c.post(
        "users",
        json!({"username":"second-admin","password":"synthetic-only-123","role":"super_admin"}),
        201,
    )
    .await;
    // With another Super Admin present, changing one's own role or sign-in is still refused.
    for change in [json!({"role":"manager"}), json!({"active":false})] {
        c.send(
            "PATCH",
            &format!("users/{}", key(&me)),
            change,
            rev(&me),
            403,
        )
        .await;
    }
    let still = c.get(&format!("users/{}", key(&me)), 200).await;
    assert_eq!(
        (
            still["user"]["role"].as_str(),
            still["user"]["active"].as_bool()
        ),
        (Some("super_admin"), Some(true))
    );
}

#[tokio::test]
async fn donor_copy_keeps_the_clinical_minimum_only() {
    let (c, _dir, p, db) = Client::fixture().await;
    sqlx::query("UPDATE patients SET b_form='1234567890123',secondary_phone='0311-1111111',hep_b='positive',hep_c='negative',hiv='positive',previous_treatments='Synthetic prior interferon',status_note='Synthetic status remark',clinical_notes='Synthetic clinical remark',extra_data='{\"synthetic\":\"extra\"}' WHERE id=?").bind(&p).execute(&db).await.unwrap();
    sqlx::query("UPDATE families SET verification_notes='Synthetic note',mother_name='Synthetic Mother',mother_occupation='Synthetic tailoring',occupation='Synthetic driver',work_details='Synthetic Transport Company'")
        .execute(&db)
        .await
        .unwrap();
    // A brother, a performed transfusion with a reaction note and a support change.
    let village = c.get(&format!("patients/{p}"), 200).await["patient"]["village_id"].clone();
    let family = c.get(&format!("patients/{p}"), 200).await["patient"]["family_id"].clone();
    c.post("patients", json!({"patient":{"full_name":"Synthetic Brother","dob":"2016-05-01","gender":"male","blood_group":"A+","address":"Synthetic","village_id":village,"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"id":family},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,"financial_assistance":false},"media_ids":[]}), 201).await;
    c.post("transfusions", json!({"patient_id":p,"performed_on":day(-3),"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"mild","reaction_notes":"Synthetic rash note"}), 201).await;
    // A cancelled booking whose reason is staff free text.
    let booking = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(4)}), 201)
        .await;
    c.send(
        "POST",
        &format!("transfusions/{}/cancel", key(&booking)),
        json!({"reason":"other","note":"Synthetic cancel remark"}),
        rev(&booking),
        200,
    )
    .await;
    c.post("consultations", json!({"patient_id":p,"scheduled_on":day(-2),"completed_on":day(-2),"status":"completed","doctor":"Dr. Synthetic","facility":"Demo OPD","purpose":"Synthetic viral follow-up","weight_kg":18.5,"height_cm":112.0,"instructions":"Synthetic home advice","treatment":"Synthetic private plan"}), 201).await;
    // A viral screening report with an open order, and a custom HBsAg reading recorded beside an
    // ordinary reading in another category.
    let types = c.get("lab-test-types", 200).await;
    let viral = match types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "Viral screening")
    {
        Some(t) => t["id"].clone(),
        None => c
            .post("lab-test-types", json!({"name":"Viral screening"}), 201)
            .await["id"]
            .clone(),
    };
    let blood = c
        .post(
            "lab-test-types",
            json!({"name":"Synthetic blood panel"}),
            201,
        )
        .await["id"]
        .clone();
    let hcv = c
        .post(
            "lab-metrics",
            json!({"test_type_id":viral,"name":"Anti-HCV","unit":"index"}),
            201,
        )
        .await["id"]
        .clone();
    let hbsag = c
        .post(
            "lab-metrics",
            json!({"test_type_id":blood,"name":"HBsAg (rapid)","unit":"index"}),
            201,
        )
        .await["id"]
        .clone();
    let short = c
        .post(
            "lab-metrics",
            json!({"test_type_id":blood,"name":"Hep C (rapid)","unit":"index"}),
            201,
        )
        .await["id"]
        .clone();
    let hbsab = c
        .post(
            "lab-metrics",
            json!({"test_type_id":blood,"name":"Anti-HBs","unit":"mIU/mL"}),
            201,
        )
        .await["id"]
        .clone();
    let hbeag = c
        .post(
            "lab-metrics",
            json!({"test_type_id":blood,"name":"HBeAg","unit":"index"}),
            201,
        )
        .await["id"]
        .clone();
    let ferritin = c
        .post(
            "lab-metrics",
            json!({"test_type_id":blood,"name":"Synthetic ferritin","unit":"ng/mL"}),
            201,
        )
        .await["id"]
        .clone();
    c.post(
        "lab-orders",
        json!({"patient_id":p,"test_type_id":viral,"due_on":day(5)}),
        201,
    )
    .await;
    let media = c.upload("lab_report", "report").await;
    c.post("lab-reports", json!({"patient_id":p,"test_type_id":viral,"test_date":day(-2),"lab_name":"Synthetic viral lab","media_ids":[media],"values":[{"metric_id":hcv,"value":41.53}]}), 201).await;
    let media = c.upload("lab_report", "report").await;
    c.post("lab-reports", json!({"patient_id":p,"test_type_id":blood,"test_date":day(-1),"lab_name":"Synthetic mixed lab","media_ids":[media],"values":[{"metric_id":hbsag,"value":37.25},{"metric_id":short,"value":42.87},{"metric_id":hbsab,"value":51.12},{"metric_id":hbeag,"value":63.44},{"metric_id":ferritin,"value":812}]}), 201).await;
    let full = c.get(&format!("patients/{p}/print"), 200).await;
    assert_eq!(full["copy"], "full");
    let full_text = full.to_string();
    for shown in [
        "Synthetic viral lab",
        "Anti-HCV",
        "HBsAg (rapid)",
        "37.25",
        "Hep C (rapid)",
        "42.87",
    ] {
        assert!(full_text.contains(shown), "full copy keeps {shown}");
    }
    let phone = full["sections"]["patient"]["phone"]
        .as_str()
        .unwrap()
        .to_string();
    let father = full["sections"]["family"]["father_cnic"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(!phone.is_empty() && !father.is_empty());
    assert_eq!(full["sections"]["patient"]["hep_b"], "positive");
    assert!(full["sections"]["warnings"]
        .as_array()
        .unwrap()
        .contains(&json!("HIV")));
    assert_eq!(full["sections"]["siblings"].as_array().unwrap().len(), 1);
    assert!(!full["sections"]["activity"].as_array().unwrap().is_empty());
    assert!(full["sections"]["assistance"].is_array());
    let safe = c
        .get(&format!("patients/{p}/print?copy=donor_safe"), 200)
        .await;
    assert_eq!(safe["copy"], "donor_safe");
    let sections = &safe["sections"];
    let patient = &sections["patient"];
    // Every field the owner removed from the donor copy is empty on the wire.
    for field in [
        "b_form",
        "secondary_phone",
        "hep_b",
        "hep_c",
        "hiv",
        "previous_treatments",
        "status_note",
        "clinical_notes",
        "extra_data",
    ] {
        assert!(patient[field].is_null(), "patient.{field}");
    }
    assert_eq!(
        (patient["phone"].as_str(), patient["address"].as_str()),
        (Some(""), Some(""))
    );
    let family = &sections["family"];
    for field in [
        "father_cnic",
        "verification_notes",
        "mother_name",
        "mother_occupation",
        "occupation",
        "work_details",
    ] {
        assert!(family[field].is_null(), "family.{field}");
    }
    assert_eq!(family["income_paisa"], 0);
    for list in ["warnings", "siblings", "history", "documents", "activity"] {
        assert_eq!(sections[list], json!([]), "{list}");
    }
    assert!(sections["assistance"].is_null());
    let visits = sections["transfusions"].as_array().unwrap();
    assert!(!visits.is_empty());
    assert!(visits.iter().all(|t| t["reaction_notes"].is_null()
        && t["mismatch_reason"].is_null()
        && t["cancel_reason"].is_null()));
    // The cancelled booking stays on the copy, without its reason.
    assert!(visits
        .iter()
        .any(|t| t["id"] == booking["id"] && t["cancelled_at"].is_string()));
    let checkups = sections["consultations"].as_array().unwrap();
    assert_eq!(checkups.len(), 1);
    assert_eq!(checkups[0]["status"], "completed");
    assert_eq!(checkups[0]["weight_kg"], 18.5);
    assert_eq!(checkups[0]["height_cm"], 112.0);
    assert_eq!(checkups[0]["purpose"], "");
    assert!(checkups[0]["instructions"].is_null());
    assert!(checkups[0]["treatment"].is_null());
    assert!(sections["support"]["notes"].is_null());
    let text = safe.to_string();
    for secret in [
        "1234567890123",
        phone.as_str(),
        "0311-1111111",
        father.as_str(),
        "Synthetic note",
        "Synthetic Mother",
        "Synthetic tailoring",
        "Synthetic driver",
        "Synthetic Transport Company",
        "Synthetic Brother",
        "Synthetic prior interferon",
        "Synthetic status remark",
        "Synthetic clinical remark",
        "Synthetic viral follow-up",
        "Synthetic home advice",
        "Synthetic private plan",
        "Synthetic rash note",
        "Synthetic cancel remark",
        "synthetic\\\":\\\"extra",
        "positive",
    ] {
        assert!(!text.contains(secret), "{secret} leaked");
    }
    // Viral screening: no screening category, reading, report or order is left on the copy.
    for gone in [
        "Synthetic viral lab",
        // The category name as a value; the hidden list's "Viral screening lab results" is expected.
        "\"Viral screening\"",
        "Anti-HCV",
        "Anti-HBs",
        "HBeAg",
        "HBsAg (rapid)",
        "Hep C (rapid)",
        "42.87",
        "41.53",
        "37.25",
        "51.12",
        "63.44",
    ] {
        assert!(!text.contains(gone), "{gone} leaked");
    }
    for list in ["reports", "orders"] {
        assert!(sections[list]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["test_type_id"] != viral));
    }
    // The ordinary reading in the mixed report stays, without the HBsAg value.
    let mixed = sections["reports"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["lab_name"] == "Synthetic mixed lab")
        .expect("mixed report kept");
    assert_eq!(mixed["values"].as_array().unwrap().len(), 1);
    assert_eq!(mixed["values"][0]["metric_id"], ferritin);
    assert!(text.contains("Synthetic ferritin"));
    let hidden = safe["hidden"].as_array().unwrap();
    for name in [
        "Viral screening lab results",
        "Hepatitis B, hepatitis C and HIV results",
        "Brothers and sisters",
        "Financial aid",
        "Documents and activity",
    ] {
        assert!(hidden.contains(&json!(name)), "{name}");
    }
    // Kept: name, registration number, diagnosis, village, transfusions.
    assert_eq!(patient["full_name"], "Demo Child");
    assert_eq!(patient["reg_no"], full["sections"]["patient"]["reg_no"]);
    assert_eq!(patient["diagnosis"], "Synthetic");
    assert_eq!(sections["area"], full["sections"]["area"]);
    // The POST print route takes the same option; other templates and values are refused.
    let posted = c
        .post(
            "outputs/patient-file",
            json!({"id":p,"format":"a4","copy":"donor_safe"}),
            200,
        )
        .await;
    assert_eq!(posted["sections"]["patient"]["phone"], "");
    assert!(posted["sections"]["patient"]["hiv"].is_null());
    assert_eq!(posted["sections"]["activity"], json!([]));
    c.post(
        "outputs/registration-slip",
        json!({"id":p,"format":"a4","copy":"donor_safe"}),
        400,
    )
    .await;
    c.get(&format!("patients/{p}/print?copy=public"), 400).await;
    let outsider = c.restricted(&[("profile", "none")]).await;
    outsider
        .get(&format!("patients/{p}/print?copy=donor_safe"), 403)
        .await;
}

#[tokio::test]
async fn every_report_saves_with_a_readable_file_name_and_bom() {
    let dir = tempfile::tempdir().unwrap();
    let csv = dir.path().join("csv");
    std::fs::create_dir(&csv).unwrap();
    let mut s = App::new(
        db::memory().await.unwrap(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    s.qa_csv_dir = Some(csv.clone());
    let mut c = Client {
        setup: s.setup.clone(),
        router: thalas::router(s, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"staff","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    c.token = c
        .post(
            "auth/login",
            json!({"username":"staff","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    let today = (chrono::Utc::now() + chrono::Duration::hours(5))
        .date_naive()
        .to_string();
    for (key, name) in [
        ("area", format!("Children_by_Area_{today}.csv")),
        (
            "blood-groups",
            format!("Children_by_Blood_Group_{today}.csv"),
        ),
        (
            "deserving-families",
            format!("Deserving_Families_{today}.csv"),
        ),
        (
            "monthly-transfusions",
            "Monthly_Transfusions_February_2024.csv".into(),
        ),
        (
            "monthly-checkups",
            "Monthly_Checkups_February_2024.csv".into(),
        ),
        ("dispensed", "Medicines_Dispensed_February_2024.csv".into()),
        ("stock", format!("Medicine_Stock_{today}.csv")),
        (
            "assistance",
            "Financial_Assistance_Paid_February_2024.csv".into(),
        ),
        ("ledger", "Cash_Book_Entries_February_2024.csv".into()),
        (
            "income-expense",
            "Income_and_Expense_February_2024.csv".into(),
        ),
        ("categories", "Spending_by_Kind_February_2024.csv".into()),
        ("utilization", "Zakat_Use_February_2024.csv".into()),
    ] {
        let saved = c
            .post(
                &format!("reports/{key}/save?format=csv&month=2024-02"),
                Value::Null,
                200,
            )
            .await;
        assert_eq!(saved, json!(name), "{key}");
        let bytes = std::fs::read(csv.join(&name)).unwrap();
        assert!(bytes.starts_with("\u{feff}\"".as_bytes()), "{key}");
    }
    // Screens, paper and files read the same plain report names.
    let ie = c.get("reports/income-expense?month=2024-02", 200).await;
    assert_eq!(ie["title"], "Income and expense, February 2024");
    assert_eq!(c.get("reports/stock", 200).await["title"], "Medicine stock");
    let a4 = c
        .post(
            "outputs/report",
            json!({"format":"a4","id":"income-expense","filters":{"month":"2024-02"}}),
            200,
        )
        .await;
    assert_eq!(a4["title"], "Income and expense, February 2024");
    assert_eq!(
        a4["file_parts"],
        json!(["Income and Expense", "February 2024"])
    );
    // Blood groups keep every group with zero and end with the total.
    let groups = c.get("reports/blood-groups", 200).await["rows"].clone();
    assert_eq!(groups.as_array().unwrap().len(), 9);
    assert_eq!(groups[0], json!(["A+", "0"]));
    assert_eq!(groups[8], json!(["Total", "0"]));
}

#[tokio::test]
async fn audit_log_reads_in_plain_words_and_filters_by_area() {
    let (c, _dir, p, _) = Client::fixture().await;
    let booking = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    c.send(
        "POST",
        &format!("transfusions/{}/cancel", key(&booking)),
        json!({"reason":"other","note":"Family travelled"}),
        rev(&booking),
        200,
    )
    .await;
    c.staff_member("Audit staff", "0000000000009", "2024-01-01", "active")
        .await;
    let staff = c.get("audit-logs?area=staff", 200).await;
    assert!(!staff.as_array().unwrap().is_empty());
    assert!(staff
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["module"] == "hr" && e["area"] == "staff"));
    let patients = c.get("audit-logs?area=patients&limit=100", 200).await;
    let cancel = patients
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["reason"] == "Booking cancelled: Family travelled")
        .unwrap();
    assert!(cancel["description"]
        .as_str()
        .unwrap()
        .ends_with(": Booking cancelled: Family travelled"));
    assert!(cancel["record_label"]
        .as_str()
        .unwrap()
        .starts_with("Transfusion for Demo Child"));
    let sign_in = c.get("audit-logs?area=sign_in", 200).await;
    assert_eq!(sign_in[0]["description"], "Signed in");
    c.get("audit-logs?area=everything", 400).await;
    // No entry shows a raw id or code.
    for e in c.get("audit-logs?limit=100", 200).await.as_array().unwrap() {
        let d = e["description"].as_str().unwrap();
        assert!(
            !d.is_empty() && !d.contains('#') && !d.contains("VENDOR_SUPPORT"),
            "{d}"
        );
    }
}

#[tokio::test]
async fn lists_filter_by_lifecycle_village_and_donor() {
    let (c, _dir, p, _) = Client::fixture().await;
    c.post("transfusions", json!({"patient_id":p,"due_on":day(4)}), 201)
        .await;
    let child = c.get(&format!("patients/{p}"), 200).await;
    let village = child["patient"]["village_id"].as_str().unwrap().to_string();
    let active = c.get("patients?lifecycle=active", 200).await;
    assert_eq!(
        (
            active[0]["next_due"].as_str(),
            active[0]["stopped"].as_bool()
        ),
        (Some(day(4).as_str()), Some(false))
    );
    c.send(
        "POST",
        &format!("patients/{p}/lifecycle"),
        json!({"lifecycle_status":"deceased","status_date":day(0),"status_note":"Synthetic"}),
        rev(&child["patient"]),
        200,
    )
    .await;
    assert_eq!(c.get("patients?lifecycle=active", 200).await, json!([]));
    let gone = c
        .get(
            &format!("patients?lifecycle=deceased&village_id={village}"),
            200,
        )
        .await;
    assert_eq!(gone[0]["stopped"], true);
    assert!(gone[0]["next_due"].is_null());
    assert_eq!(c.get("patients?village_id=elsewhere", 200).await, json!([]));
    c.get("patients?lifecycle=sleeping", 400).await;
    // Overdue pledges for one donor; financial donors by village.
    let v = c.get(&format!("villages/{village}"), 200).await;
    let t = c
        .get(
            &format!("tehsils/{}", v["tehsil_id"].as_str().unwrap()),
            200,
        )
        .await;
    let donor = c.post("financial-donors", json!({"name":"Monthly giver","kind":"monthly","pledge_paisa":5000,"pledge_start":"2024-01-01","district_id":t["district_id"],"tehsil_id":t["id"],"village_id":village}), 201).await;
    c.post("financial-donors", json!({"name":"Other giver","kind":"monthly","pledge_paisa":5000,"pledge_start":"2024-01-01"}), 201).await;
    let mine = c
        .get(
            &format!("pledges/overdue?month=2024-03&donor_id={}", key(&donor)),
            200,
        )
        .await;
    assert_eq!(mine.as_array().unwrap().len(), 1);
    assert_eq!(
        c.get("pledges/overdue?month=2024-03", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let local = c
        .get(&format!("financial-donors?village_id={village}"), 200)
        .await;
    assert_eq!(local.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn lab_values_and_comparison_follow_the_cbc_reading_order() {
    let (c, _dir, p, _) = Client::fixture().await;
    let types = c.get("lab-test-types", 200).await;
    let cbc = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "CBC")
        .unwrap()
        .clone();
    let metrics: Vec<Value> = c
        .get("lab-metrics?limit=100", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["test_type_id"] == cbc["id"])
        .cloned()
        .collect();
    let names: Vec<_> = metrics
        .iter()
        .map(|m| m["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "Hb",
            "WBC",
            "Platelets",
            "RBC",
            "HCT / PCV",
            "MCV",
            "MCH",
            "MCHC"
        ]
    );
    // Readings entered in reverse come back in reading order, in every report and the comparison.
    let mut ids = vec![];
    for date in ["2024-01-01", "2024-02-01"] {
        let values: Vec<_> = metrics
            .iter()
            .rev()
            .map(|m| json!({"metric_id":m["id"],"value":5.0}))
            .collect();
        let file = c.upload("lab_report", "report").await;
        let r = c.post("lab-reports", json!({"patient_id":p,"test_type_id":cbc["id"],"test_date":date,"lab_name":"Demo","values":values,"media_ids":[file]}), 201).await;
        let order: Vec<_> = r["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["metric_id"].clone())
            .collect();
        assert_eq!(
            order,
            metrics.iter().map(|m| m["id"].clone()).collect::<Vec<_>>()
        );
        ids.push(key(&r).to_string());
    }
    let cmp = c
        .get(
            &format!("patients/{p}/lab-comparison?report_ids={}", ids.join(",")),
            200,
        )
        .await;
    let first: Vec<_> = cmp
        .as_array()
        .unwrap()
        .iter()
        .take(8)
        .map(|v| v["metric_id"].clone())
        .collect();
    assert_eq!(
        first,
        metrics.iter().map(|m| m["id"].clone()).collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn directory_rows_carry_the_photo_only_for_registration_viewers() {
    let (c, _dir, p, _) = Client::fixture().await;
    let row = |rows: &Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == json!(p))
            .unwrap()
            .clone()
    };
    // No photo saved yet.
    assert!(row(&c.get("patients", 200).await)["photo_id"].is_null());
    let mut body = b"--demo\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nphoto\r\n--demo\r\nContent-Disposition: form-data; name=\"owner_kind\"\r\n\r\npatient\r\n--demo\r\nContent-Disposition: form-data; name=\"file\"; filename=\"face.png\"\r\nContent-Type: image/png\r\n\r\n".to_vec();
    body.extend_from_slice(b"\x89PNG\r\n\x1a\nsynthetic\r\n--demo--\r\n");
    let req = Request::builder()
        .uri("/api/v1/media")
        .method("POST")
        .header("host", "localhost")
        .header("authorization", format!("Bearer {}", c.token))
        .header("content-type", "multipart/form-data; boundary=demo")
        .body(Body::from(body))
        .unwrap();
    let result = c.router.clone().oneshot(req).await.unwrap();
    assert_eq!(result.status(), 201);
    let result: Value =
        serde_json::from_slice(&to_bytes(result.into_body(), 4096).await.unwrap()).unwrap();
    let photo = result["data"]["id"].clone();
    // A staged photo is not the child's photo until it is linked.
    assert!(row(&c.get("patients", 200).await)["photo_id"].is_null());
    let child = c.get(&format!("patients/{p}"), 200).await;
    c.send(
        "POST",
        &format!("patients/{p}/documents"),
        json!({"media_ids":[photo]}),
        rev(&child["patient"]),
        200,
    )
    .await;
    let hit = row(&c.get("patients?lifecycle=active", 200).await);
    assert_eq!(hit["photo_id"], photo);
    // Siblings on a profile carry it too.
    let sister = c
        .child(&p, "Photo Sister", c.family_of(&p).await, json!({}))
        .await;
    let profile = c.get(&format!("patients/{}", key(&sister)), 200).await;
    assert_eq!(profile["siblings"][0]["photo_id"], photo);
    // Without registration view the id is withheld; the row itself still shows.
    let viewer = c.restricted(&[("registration", "none")]).await;
    let seen = row(&viewer.get("patients", 200).await);
    assert!(seen["photo_id"].is_null());
    assert_eq!(seen["full_name"], hit["full_name"]);
    // Without profile view there is no directory at all.
    let viewer = c.restricted(&[("profile", "none")]).await;
    viewer.get("patients", 403).await;
}

#[tokio::test]
async fn lab_category_usage_explains_why_retire_is_refused() {
    let (c, _dir, p, _) = Client::fixture().await;
    let unused = c
        .post(
            "lab-test-types",
            json!({"name":"Synthetic empty panel"}),
            201,
        )
        .await;
    let used = c
        .post(
            "lab-test-types",
            json!({"name":"Synthetic used panel"}),
            201,
        )
        .await;
    c.post(
        "lab-orders",
        json!({"patient_id":p,"test_type_id":used["id"],"due_on":"2024-01-02"}),
        201,
    )
    .await;
    let usage = c.get("lab-test-types/usage", 200).await;
    let of = |id: &Value| {
        usage
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["test_type_id"] == *id)
            .cloned()
            .unwrap()
    };
    assert_eq!(
        (
            of(&unused["id"])["reports"].as_i64(),
            of(&unused["id"])["orders"].as_i64()
        ),
        (Some(0), Some(0))
    );
    assert_eq!(of(&used["id"])["orders"], 1);
    // The category with an order stays; the empty one retires and leaves the usage list.
    let code = c
        .refused(
            "POST",
            &format!("lab-test-types/{}/retire", key(&used)),
            json!({"reason":"Synthetic"}),
            rev(&used),
            409,
        )
        .await;
    assert_eq!(code, "CONFLICT");
    c.send(
        "POST",
        &format!("lab-test-types/{}/retire", key(&unused)),
        json!({"reason":"Synthetic"}),
        rev(&unused),
        200,
    )
    .await;
    let after = c.get("lab-test-types/usage", 200).await;
    assert!(!after
        .as_array()
        .unwrap()
        .iter()
        .any(|u| u["test_type_id"] == unused["id"]));
}

fn fact(doc: &Value, label: &str) -> String {
    doc["facts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["label"] == label)
        .map(|f| f["value"].as_str().unwrap().to_string())
        .unwrap_or_default()
}

#[tokio::test]
async fn m7_receipt_and_statement_print_as_signed_documents_with_contact_and_words() {
    let (c, _dir, _, _db) = Client::fixture().await;
    let d = c
        .post(
            "financial-donors",
            json!({"name":"Synthetic Print Donor","kind":"one_time","pledge_paisa":0,"phone":"03001112233","email":"donor@example.org","city":"Mirpur","country":"Pakistan"}),
            201,
        )
        .await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let gift = c
        .post(
            "donations",
            json!({"donor_id":key(&d),"amount_paisa":12000000,"fund":"zakat","method":"cash","received_on":"2024-03-05","account_id":key(cash),"reference":"TRX-1"}),
            201,
        )
        .await;
    let receipt = c
        .post(
            "outputs/receipt",
            json!({"format":"a4","id":key(&gift)}),
            200,
        )
        .await;
    assert_eq!(receipt["title"], "Donation receipt");
    assert_eq!(receipt["sections"], json!([]));
    assert_eq!(fact(&receipt, "Receipt number"), "REC-2024-0001");
    assert_eq!(fact(&receipt, "Date received"), "5 Mar 2024");
    assert_eq!(fact(&receipt, "Received from"), "Synthetic Print Donor");
    assert_eq!(fact(&receipt, "Phone"), "0300 1112233");
    assert_eq!(fact(&receipt, "Email"), "donor@example.org");
    assert_eq!(fact(&receipt, "City"), "Mirpur, Pakistan");
    assert_eq!(fact(&receipt, "Paid by"), "Cash");
    assert_eq!(fact(&receipt, "Fund"), "Zakat");
    assert_eq!(fact(&receipt, "Reference"), "TRX-1");
    assert_eq!(fact(&receipt, "Amount"), "PKR 120,000.00");
    // Owner decision D7: lakh and crore.
    assert_eq!(
        fact(&receipt, "Amount in words"),
        "Rupees one lakh twenty thousand only"
    );
    assert_eq!(
        receipt["signatures"],
        json!(["Received by", "Authorised signature and stamp"])
    );
    assert_eq!(
        receipt["file_parts"],
        json!([
            "Synthetic Print Donor",
            "REC-2024-0001",
            "Donation Receipt",
            "2024-03-05"
        ])
    );
    // A donor without contact details prints no empty contact lines.
    let bare = c
        .post(
            "financial-donors",
            json!({"name":"Bare Donor","kind":"one_time","pledge_paisa":0}),
            201,
        )
        .await;
    let small = c
        .post(
            "donations",
            json!({"donor_id":key(&bare),"amount_paisa":150,"fund":"general","method":"cash","received_on":"2024-03-06","account_id":key(cash)}),
            201,
        )
        .await;
    let printed = c
        .post(
            "outputs/receipt",
            json!({"format":"a4","id":key(&small)}),
            200,
        )
        .await;
    let labels: Vec<&str> = printed["facts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["label"].as_str().unwrap())
        .collect();
    assert!(!labels.contains(&"Phone") && !labels.contains(&"Email") && !labels.contains(&"City"));
    assert_eq!(
        fact(&printed, "Amount in words"),
        "Rupees one and fifty paisa only"
    );
    // The annual statement: two total lines, cancelled receipts listed but not counted.
    let statement = c
        .post(
            "outputs/statement",
            json!({"format":"a4","id":key(&d),"filters":{"year":2024}}),
            200,
        )
        .await;
    assert_eq!(statement["title"], "Annual donation statement 2024");
    assert_eq!(
        statement["sections"][0]["totals_paisa"],
        json!({"In kind":0,"Total donations":12000000})
    );
    assert_eq!(
        statement["sections"][0]["columns"],
        json!(["Received", "Receipt", "Paid by", "Fund", "PKR", "Status"])
    );
    assert_eq!(
        statement["file_parts"],
        json!(["Synthetic Print Donor", "Annual Statement", "2024"])
    );
    assert_eq!(fact(&statement, "Phone"), "0300 1112233");
    // Invalid and denied.
    c.post("outputs/receipt", json!({"format":"a4"}), 400).await;
    c.post(
        "outputs/receipt",
        json!({"format":"pdf","id":key(&gift)}),
        400,
    )
    .await;
    let other = c.restricted(&[("donations", "none")]).await;
    other
        .post(
            "outputs/receipt",
            json!({"format":"a4","id":key(&gift)}),
            403,
        )
        .await;
    other
        .post(
            "outputs/statement",
            json!({"format":"a4","id":key(&d),"filters":{"year":2024}}),
            403,
        )
        .await;
}

#[tokio::test]
async fn m7_salary_slip_and_payroll_sheet_print_earnings_totals_and_account() {
    let (c, _dir, _, _db) = Client::fixture().await;
    let mut staff = vec![];
    for (i, base) in [100000i64, 250050].iter().enumerate() {
        staff.push(
            c.post(
                "staff",
                json!({"name":format!("Print staff {i}"),"phone":"000","cnic":format!("123450000000{i}"),"designation":"Counsellor","address":"Test","joined_on":"2024-01-01","base_paisa":base,"status":"active"}),
                201,
            )
            .await,
        );
    }
    let cash = &c.get("payment-accounts", 200).await[0];
    let run = c
        .post(
            "payroll-runs",
            json!({"month":"2024-02","account_id":key(cash)}),
            201,
        )
        .await;
    let path = format!("payroll-runs/{}", key(&run));
    let items = c.get(&format!("{path}/items"), 200).await;
    let first = by(&items, "name", "Print staff 0");
    c.send(
        "PATCH",
        &format!("payroll-items/{}", key(first)),
        json!({"allowance_paisa":5000,"deduction_paisa":2000,"advance_paisa":1000}),
        rev(first),
        200,
    )
    .await;
    let items = c.get(&format!("{path}/items"), 200).await;
    let first = by(&items, "name", "Print staff 0");
    let slip = c
        .post(
            "outputs/salary-slip",
            json!({"format":"a4","id":key(first)}),
            200,
        )
        .await;
    assert_eq!(slip["title"], "Salary slip, February 2024");
    assert_eq!(fact(&slip, "Name"), "Print staff 0");
    assert_eq!(fact(&slip, "CNIC"), "12345-0000000-0");
    assert_eq!(fact(&slip, "Status"), "Draft");
    assert_eq!(fact(&slip, "Paid from"), cash["name"].as_str().unwrap());
    let table = &slip["sections"][0];
    assert_eq!(table["columns"], json!(["Item", "Earnings", "Deductions"]));
    assert_eq!(
        table["rows"].as_array().unwrap().last().unwrap(),
        &json!(["Total", "1,050.00", "30.00"])
    );
    assert_eq!(table["totals_paisa"]["Net pay"], 102000);
    assert_eq!(
        slip["notes"],
        json!([
            "Net pay in words: Rupees one thousand twenty only",
            "Names and staff codes are as they are in staff records today."
        ])
    );
    assert_eq!(
        slip["signatures"],
        json!(["Employee signature", "Authorised signature"])
    );
    assert_eq!(slip["file_parts"][1], first["staff_code"]);
    assert_eq!(slip["file_parts"][2], "Salary Slip");
    assert_eq!(slip["file_parts"][3], "2024-02");
    let sheet = c
        .post(
            "outputs/payroll-sheet",
            json!({"format":"a4","id":key(&run)}),
            200,
        )
        .await;
    assert_eq!(sheet["title"], "Payroll sheet, February 2024");
    assert_eq!(fact(&sheet, "Staff paid"), "2");
    let rows = sheet["sections"][0]["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(
        rows.last().unwrap(),
        &json!(["Total", "", "3,500.50", "50.00", "20.00", "10.00", "3,520.50"])
    );
    assert_eq!(sheet["file_parts"], json!(["Payroll Sheet", "2024-02"]));
    let blocked = c.restricted(&[("hr", "none")]).await;
    blocked
        .post(
            "outputs/salary-slip",
            json!({"format":"a4","id":key(first)}),
            403,
        )
        .await;
}

#[tokio::test]
async fn m7_cancelled_booking_reads_on_the_day_it_was_cancelled() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let booking = c
        .post(
            "transfusions",
            json!({"patient_id":p,"due_on":day(30)}),
            201,
        )
        .await;
    c.send(
        "POST",
        &format!("transfusions/{}/cancel", key(&booking)),
        json!({"reason":"booked_by_mistake"}),
        rev(&booking),
        200,
    )
    .await;
    let profile = c.get(&format!("patients/{p}"), 200).await;
    let activity = profile["activity"].as_array().unwrap();
    let row = activity
        .iter()
        .find(|a| a["event"].as_str().unwrap().contains("cancelled"))
        .unwrap();
    let due = thalas::core::text::date(&day(30));
    assert_eq!(
        row["event"],
        format!("Booking for {due} cancelled: Booked by mistake")
    );
    assert_eq!(row["date"], day(0), "listed on the day it was cancelled");
    // Nothing dated in the future sorts above it for this child.
    assert_eq!(activity[0]["date"], day(0));
    // The full print carries the same row; the date range filters on the booking's own date.
    let printed = c
        .post("outputs/patient-file", json!({"format":"a4","id":p}), 200)
        .await;
    assert!(printed["sections"]["activity"]
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["event"] == row["event"]));
}

/// 6,000 donations from two donors (large clinic): each page of the donation list is one
/// bounded SQL read instead of a rebuild of the whole list, and walking every page still
/// returns exactly the independent SQL order for both sorts and for a donor and date filter,
/// with cancelled receipts flagged. The newest page alone is what "Recent donations" reads.
#[tokio::test]
async fn donation_list_pages_in_sql_without_rebuilding_the_list_per_page() {
    use std::sync::atomic::Ordering::SeqCst;
    let (c, _dir, _, db) = Client::fixture().await;
    let first = c
        .post(
            "financial-donors",
            json!({"name":"Synthetic donor A","kind":"one_time","pledge_paisa":0}),
            201,
        )
        .await;
    let second = c
        .post(
            "financial-donors",
            json!({"name":"Synthetic donor B","kind":"one_time","pledge_paisa":0}),
            201,
        )
        .await;
    let (a, b) = (key(&first).to_owned(), key(&second).to_owned());
    let cash = key(&c.get("payment-accounts", 200).await[0]).to_owned();
    c.post("donations", json!({"donor_id":a,"amount_paisa":5000,"fund":"general","method":"cash","received_on":"2024-03-01","account_id":cash}), 201).await;
    let actor: String = sqlx::query_scalar("SELECT created_by FROM donations LIMIT 1")
        .fetch_one(&db)
        .await
        .unwrap();
    // Received dates repeat every 28 rows and entry stamps tie in pairs, so ties are decided by id.
    let seed = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<6000)";
    sqlx::query(sqlx::AssertSqlSafe(format!("{seed} INSERT INTO donations(id,created_at,updated_at,created_by,receipt_no,donor_id,received_on,amount_paisa,fund,method,account_id)
        SELECT printf('00000004-0000-4000-8000-%012d',i),printf('2024-02-01T%02d:%02d:00Z',(i/2)/60%24,(i/2)%60),'2024-02-01',?1,printf('SYN-%d',i),CASE i%2 WHEN 1 THEN ?2 ELSE ?3 END,printf('2024-01-%02d',1+i%28),100+i,'general','cash',?4 FROM n")))
        .bind(&actor).bind(&a).bind(&b).bind(&cash).execute(&db).await.unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!("{seed} INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,donation_id)
        SELECT printf('00000005-0000-4000-8000-%012d',i),'2024-02-01','2024-02-01',?1,printf('SYNV-%d',i),printf('2024-01-%02d',1+i%28),'income',?2,'general',100+i,printf('00000004-0000-4000-8000-%012d',i) FROM n")))
        .bind(&actor).bind(&cash).execute(&db).await.unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!("{seed} INSERT INTO voucher_voids(id,created_at,updated_at,created_by,voucher_id,reason)
        SELECT printf('00000006-0000-4000-8000-%012d',i),'2024-02-02','2024-02-02',?1,printf('00000005-0000-4000-8000-%012d',i),'Synthetic cancellation' FROM n WHERE i%500=0")))
        .bind(&actor).execute(&db).await.unwrap();
    // "Recent donations" on the donor list: one request, newest received first.
    let (code, body) = c.envelope("donations?sort=date&limit=50").await;
    assert_eq!(code, 200);
    assert_eq!(body["data"].as_array().unwrap().len(), 50);
    assert_eq!(body["data"][0]["received_on"], "2024-03-01");
    assert!(body["meta"]["next_cursor"].is_string());

    count_statements_on(&db, &DONATION_STATEMENTS).await;
    let filter = format!("&donor_id={a}&from=2024-01-05&to=2024-01-20");
    for (path, order, extra) in [
        (
            "donations?sort=date",
            "d.received_on DESC,d.id",
            String::new(),
        ),
        (
            "donations?sort=created_at",
            "d.created_at DESC,d.id",
            String::new(),
        ),
        (
            "donations?sort=date",
            "d.received_on DESC,d.id",
            format!(
                " AND d.donor_id='{a}' AND d.received_on BETWEEN '2024-01-05' AND '2024-01-20'"
            ),
        ),
    ] {
        let url = if extra.is_empty() {
            format!("{path}&limit=100")
        } else {
            format!("{path}{filter}&limit=100")
        };
        let expected: Vec<(String, bool)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT d.id,z.id IS NOT NULL FROM donations d JOIN accounting_vouchers v ON v.donation_id=d.id
             LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE d.deleted_at IS NULL{extra} ORDER BY {order}"
        )))
        .fetch_all(&db)
        .await
        .unwrap();
        let (mut seen, mut cursor, mut pages, mut most) = (Vec::new(), String::new(), 0, 0);
        let started = std::time::Instant::now();
        loop {
            let before = DONATION_STATEMENTS.load(SeqCst);
            let (code, body) = c.envelope(&format!("{url}{cursor}")).await;
            assert_eq!(code, 200, "{body}");
            most = most.max(DONATION_STATEMENTS.load(SeqCst) - before);
            pages += 1;
            for r in body["data"].as_array().unwrap() {
                seen.push((key(r).to_owned(), r["voided"].as_bool().unwrap()));
            }
            match body["meta"]["next_cursor"].as_str() {
                Some(next) => cursor = format!("&cursor={next}"),
                None => break,
            }
        }
        eprintln!(
            "donations {url}: {} rows in {pages} pages, {:?}, at most {most} SQL statements per page",
            seen.len(),
            started.elapsed()
        );
        assert_eq!(seen, expected, "{url}");
        assert_eq!(pages, expected.len().div_ceil(100).max(1));
        // A page reads its own rows: sign-in check and one list query, whatever the depth.
        assert!(most <= 8, "{url}: {most} statements on one page");
    }
    assert!(DONATION_STATEMENTS.load(SeqCst) > 0);
    // Cancelled receipts stay in the list, flagged.
    let voided = c.get("donations?sort=date&limit=100", 200).await;
    assert!(voided
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["voided"].is_boolean()));
    // A cursor belongs to its filter and sort.
    let (_, body) = c
        .envelope(&format!("donations?sort=date{filter}&limit=5"))
        .await;
    let next = body["meta"]["next_cursor"].as_str().unwrap().to_owned();
    for other in [
        format!("donations?sort=date&donor_id={b}&limit=5&cursor={next}"),
        format!("donations?sort=created_at{filter}&limit=5&cursor={next}"),
    ] {
        let (code, body) = c.envelope(&other).await;
        assert_eq!(
            (code, body["error"]["code"].as_str()),
            (400, Some("INVALID_CURSOR"))
        );
    }
    c.get("donations?sort=name", 400).await;
    // The donor's statement and the overdue pledge check read the same donations.
    let (code, body) = c
        .envelope(&format!("financial-donors/{a}/statement?year=2024"))
        .await;
    assert_eq!(code, 200);
    let statement = &body["data"];
    let given: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT sum(d.amount_paisa) FROM donations d JOIN accounting_vouchers v ON v.donation_id=d.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE d.donor_id='{a}' AND z.id IS NULL")))
        .fetch_one(&db).await.unwrap();
    assert_eq!(statement["totals_by_fund"]["general"], given);
    assert_eq!(statement["donations"].as_array().unwrap().len(), 3001);
    assert_eq!(
        c.get(&format!("financial-donors/{b}/statement?year=2023"), 200)
            .await["donations"],
        json!([])
    );
}

/// Today and the bell with many open items: parent contacts are read once for the whole list
/// (not once per row), items more than a week away are left out, a rescheduled checkup still
/// shows the contacts of the visit it replaced, and an item due later can still be contacted.
#[tokio::test]
async fn alert_list_reads_contacts_once_and_only_the_coming_week() {
    use std::sync::atomic::Ordering::SeqCst;
    let (c, _dir, patient, db) = Client::fixture().await;
    let actor: String = sqlx::query_scalar("SELECT created_by FROM patients WHERE id=?")
        .bind(&patient)
        .fetch_one(&db)
        .await
        .unwrap();
    let today = (chrono::Utc::now() + chrono::Duration::hours(5)).date_naive();
    let day = |n: i64| (today + chrono::Duration::days(n)).to_string();
    // 300 open lab orders for the child: 200 due in the coming week or late, 100 beyond it.
    let lab: String = sqlx::query_scalar(
        "SELECT id FROM lab_test_types WHERE deleted_at IS NULL ORDER BY name LIMIT 1",
    )
    .fetch_one(&db)
    .await
    .unwrap();
    for i in 0..300i64 {
        let due = if i < 200 {
            day(i % 15 - 7)
        } else {
            day(8 + i % 30)
        };
        sqlx::query("INSERT INTO lab_orders(id,created_at,updated_at,created_by,patient_id,test_type_id,due_on) VALUES(?1,'2024-01-01','2024-01-01',?2,?3,?4,?5)")
            .bind(format!("00000007-0000-4000-8000-{i:012}")).bind(&actor).bind(&patient).bind(&lab).bind(due)
            .execute(&db).await.unwrap();
    }
    // A contact on one near order and one on an order beyond the week.
    let near = "00000007-0000-4000-8000-000000000003";
    let far = "00000007-0000-4000-8000-000000000250";
    let rows = c.get("alerts?queue=lab", 200).await;
    let row = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["source"]["id"] == near)
        .unwrap()
        .clone();
    c.send(
        "POST",
        "alerts/contact",
        json!({"source":{"kind":"lab_order","id":near},"notes":"Synthetic call"}),
        row["updated_at"].as_str().unwrap(),
        201,
    )
    .await;
    let far_rev: String = sqlx::query_scalar("SELECT updated_at FROM lab_orders WHERE id=?")
        .bind(far)
        .fetch_one(&db)
        .await
        .unwrap();
    c.send(
        "POST",
        "alerts/contact",
        json!({"source":{"kind":"lab_order","id":far},"notes":"Booked ahead"}),
        &far_rev,
        201,
    )
    .await;

    count_statements_on(&db, &ALERT_STATEMENTS).await;
    let before = ALERT_STATEMENTS.load(SeqCst);
    let rows = c.get("alerts?queue=lab", 200).await;
    let used = ALERT_STATEMENTS.load(SeqCst) - before;
    let rows = rows.as_array().unwrap();
    let until = day(7);
    let expected: i64 = sqlx::query_scalar("SELECT count(*) FROM lab_orders WHERE report_id IS NULL AND deleted_at IS NULL AND due_on<=?")
        .bind(&until).fetch_one(&db).await.unwrap();
    assert_eq!(rows.len() as i64, expected);
    assert!(rows
        .iter()
        .all(|r| r["due_on"].as_str().unwrap() <= until.as_str()));
    assert!(!rows.iter().any(|r| r["source"]["id"] == far));
    let with = rows.iter().find(|r| r["source"]["id"] == near).unwrap();
    assert_eq!(with["contacts"][0]["notes"], "Synthetic call");
    assert_eq!(
        rows.iter()
            .filter(|r| !r["contacts"].as_array().unwrap().is_empty())
            .count(),
        1
    );
    // Sign-in check, the queue, contacts and earlier visits: a handful, not one per row.
    assert!(used <= 10, "{used} statements for {} rows", rows.len());
    let before = ALERT_STATEMENTS.load(SeqCst);
    let summary = c.get("alerts/summary", 200).await;
    assert!(ALERT_STATEMENTS.load(SeqCst) - before <= 15);
    assert!(summary["lab_tests"].as_i64().unwrap() >= expected);

    // A rescheduled checkup keeps the contact made on the visit it replaced.
    let visit = c.post("consultations", json!({"patient_id":patient,"doctor":"Synthetic doctor","facility":"Centre","purpose":"Test","scheduled_on":day(1),"status":"scheduled"}), 201).await;
    let visit_rows = c.get("alerts?queue=consultation", 200).await;
    let v = visit_rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["source"]["id"] == key(&visit))
        .unwrap()
        .clone();
    c.send(
        "POST",
        "alerts/contact",
        json!({"source":{"kind":"consultation","id":key(&visit)},"notes":"Asked to come later"}),
        v["updated_at"].as_str().unwrap(),
        201,
    )
    .await;
    let v = c
        .get("alerts?queue=consultation", 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["source"]["id"] == key(&visit))
        .unwrap()
        .clone();
    c.send("POST", "alerts/reschedule", json!({"source":{"kind":"consultation","id":key(&visit)},"due_on":day(3),"reason":"Parent asked"}), v["updated_at"].as_str().unwrap(), 200).await;
    let later = c.get("alerts?queue=consultation", 200).await;
    let moved = later
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["due_on"] == day(3).as_str())
        .unwrap();
    assert_ne!(moved["source"]["id"], key(&visit));
    assert_eq!(moved["contacts"][0]["notes"], "Asked to come later");
}

// ---- 0.1.8 rules (owner decisions 2026-12-24) ----

impl Client {
    /// A second handle on the same router and session, for closures that outlive a borrow.
    fn clone_ref(&self) -> Client {
        Client {
            router: self.router.clone(),
            setup: self.setup.clone(),
            token: self.token.clone(),
        }
    }
}
fn years_ago(n: u32) -> String {
    (thalas::modules::registration::service::today() - chrono::Months::new(12 * n)).to_string()
}
async fn audit_reason(db: &sqlx::SqlitePool, record: &str, like: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE record_id=? AND reason LIKE ?")
        .bind(record)
        .bind(like)
        .fetch_one(db)
        .await
        .unwrap()
}

#[tokio::test]
async fn donor_age_cooldown_same_day_and_replacement_round_trip() {
    let (c, _dir, p, db) = Client::fixture().await;
    let v = c.get(&format!("patients/{p}"), 200).await["patient"]["village_id"].clone();
    let body = |dob: &str| {
        json!({"name":"Synthetic donor","village_id":v,"blood_group":"A+","phone":"00000000000",
            "gender":"male","dob":dob,"status":"eligible"})
    };
    // Age 18 to 60 at registration, whole years.
    let too_young = (thalas::modules::registration::service::today()
        - chrono::Months::new(12 * 18)
        + chrono::Duration::days(1))
    .to_string();
    for dob in [too_young.as_str(), &years_ago(61)] {
        assert_eq!(
            c.refused("POST", "blood-donors", body(dob), "", 422).await,
            "DONOR_AGE"
        );
    }
    // The last donation typed at registration is checked on its own day: 18 now, 17 then.
    let mut with_last = body(&years_ago(18));
    with_last["last_donation_date"] = json!(day(-200));
    assert_eq!(
        c.refused("POST", "blood-donors", with_last.clone(), "", 422)
            .await,
        "DONOR_AGE"
    );
    with_last["dob"] = json!(years_ago(19));
    let older = c.post("blood-donors", with_last, 201).await;
    assert_eq!(older["last_donation_date"], json!(day(-200)));
    let young = c.post("blood-donors", body(&years_ago(18)), 201).await;
    c.post("blood-donors", body(&years_ago(60)), 201).await;
    // And on edit: a newer last donation date from before the donor turned 18 is refused.
    assert_eq!(
        c.refused(
            "PATCH",
            &format!("blood-donors/{}", key(&young)),
            json!({"last_donation_date":day(-100),"reason":"Synthetic paper record"}),
            rev(&young),
            422
        )
        .await,
        "DONOR_AGE"
    );
    assert_eq!(
        count(
            &db,
            &format!(
                "SELECT count(*) FROM blood_donations WHERE donor_id='{}'",
                key(&young)
            )
        )
        .await,
        0
    );
    // On the donation day too: an 18-year-old was 17 a year ago.
    assert_eq!(
        c.refused(
            "POST",
            "blood-donations",
            json!({"donor_id":key(&young),"donated_on":day(-200)}),
            "",
            422
        )
        .await,
        "DONOR_AGE"
    );
    // 90-day spacing.
    let a = c.donor(&p, "A+").await;
    let give = |on: i64| json!({"donor_id":key(&a),"donated_on":day(on)});
    c.post("blood-donations", give(-300), 201).await;
    assert_eq!(
        c.refused("POST", "blood-donations", give(-300), "", 409)
            .await,
        "DONATION_SAME_DAY"
    );
    assert_eq!(
        c.refused("POST", "blood-donations", give(-211), "", 409)
            .await,
        "DONOR_COOLDOWN"
    );
    // Day 90 is allowed; an old record within 90 days needs historical and a reason.
    c.post("blood-donations", give(-210), 201).await;
    let mut old = give(-250);
    old["historical"] = json!(true);
    c.post("blood-donations", old.clone(), 400).await;
    old["reason"] = json!("   ");
    c.post("blood-donations", old.clone(), 400).await;
    old["reason"] = json!("Entered from the paper register");
    let entered = c.post("blood-donations", old, 201).await;
    assert_eq!(
        audit_reason(
            &db,
            key(&entered),
            "Old donation entered within 90 days%paper register"
        )
        .await,
        1
    );
    // Today is not an old record: still refused.
    c.post("blood-donations", give(-110), 201).await;
    let mut now = give(-60);
    now["historical"] = json!(true);
    now["reason"] = json!("Synthetic");
    c.post("blood-donations", now.clone(), 201).await;
    now["donated_on"] = json!(day(0));
    assert_eq!(
        c.refused("POST", "blood-donations", now, "", 409).await,
        "DONOR_COOLDOWN"
    );
    // Change donor A -> B -> A on the same date (migration 017 keeps replaced rows out of the rule).
    let b = c.donor(&p, "A+").await;
    let first = c
        .get(&format!("blood-donations?donor_id={}", key(&a)), 200)
        .await
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["donated_on"] == day(-300))
        .unwrap()
        .clone();
    let moved = c
        .send(
            "POST",
            &format!("blood-donations/{}/replace", key(&first)),
            json!({"donor_id":key(&b),"reason":"Wrong donor picked"}),
            rev(&first),
            200,
        )
        .await;
    assert_eq!(moved["donor_id"], b["id"]);
    let back = c
        .send(
            "POST",
            &format!("blood-donations/{}/replace", key(&moved)),
            json!({"donor_id":key(&a),"reason":"It was the first donor after all"}),
            rev(&moved),
            200,
        )
        .await;
    assert_eq!(
        (back["donor_id"].clone(), back["donated_on"].clone()),
        (a["id"].clone(), json!(day(-300)))
    );
    assert_eq!(
        count(
            &db,
            &format!(
                "SELECT count(*) FROM blood_donations WHERE donated_on='{}' AND donor_id='{}'",
                day(-300),
                key(&a)
            )
        )
        .await,
        2
    );
    assert_eq!(
        count(
            &db,
            &format!(
                "SELECT count(*) FROM blood_donations WHERE donated_on='{}' AND deleted_at IS NULL",
                day(-300)
            )
        )
        .await,
        1
    );
    // Moving a donation to a donor who already gave that day says so.
    let other = c.donor(&p, "A+").await;
    let theirs = c
        .post(
            "blood-donations",
            json!({"donor_id":key(&other),"donated_on":day(-100)}),
            201,
        )
        .await;
    let mine = c
        .post(
            "blood-donations",
            json!({"donor_id":key(&b),"donated_on":day(-100)}),
            201,
        )
        .await;
    assert_eq!(
        c.refused(
            "POST",
            &format!("blood-donations/{}/replace", key(&mine)),
            json!({"donor_id":key(&other),"reason":"Synthetic"}),
            rev(&mine),
            409
        )
        .await,
        "DONATION_SAME_DAY"
    );
    assert!(!theirs["id"].is_null());
    // Corrections record what happened (owner default 0.1.10): a corrected date of birth that
    // puts a recorded donation outside 18 to 60 is kept with its reason and an audit note.
    let b_edit = c.get(&format!("blood-donors/{}", key(&b)), 200).await;
    let b_fixed = c
        .send(
            "PATCH",
            &format!("blood-donors/{}", key(&b)),
            json!({"dob":years_ago(18),"reason":"Real date of birth from the CNIC"}),
            rev(&b_edit),
            200,
        )
        .await;
    assert_eq!(b_fixed["dob"], json!(years_ago(18)));
    assert_eq!(
        audit_reason(
            &db,
            key(&b),
            "Real date of birth from the CNIC (donor was 17 on %, outside 18 to 60)"
        )
        .await,
        1
    );
    // A correction without a reason is still refused.
    c.send(
        "PATCH",
        &format!("blood-donors/{}", key(&b)),
        json!({"dob":years_ago(19),"reason":"  "}),
        rev(&b_fixed),
        400,
    )
    .await;
    // Moving a donation to the donor who really gave is kept when that donor was outside 18 to
    // 60 on the day, with a note on the new donor's audit row.
    let moved_young = c
        .send(
            "POST",
            &format!("blood-donations/{}/replace", key(&mine)),
            json!({"donor_id":key(&young),"reason":"Wrong donor picked"}),
            rev(&mine),
            200,
        )
        .await;
    assert_eq!(moved_young["donor_id"], young["id"]);
    assert_eq!(
        audit_reason(
            &db,
            key(&young),
            "Donation moved to%Wrong donor picked%(donor was 17 on %, outside 18 to 60)"
        )
        .await,
        1
    );
    // A new donation from before the donor turned 18 is still refused.
    assert_eq!(
        c.refused(
            "POST",
            "blood-donations",
            json!({"donor_id":key(&young),"donated_on":day(-200)}),
            "",
            422
        )
        .await,
        "DONOR_AGE"
    );
    // Editing last_donation_date within 90 days does not bypass cooldown with an edit reason alone.
    let fresh = c.get(&format!("blood-donors/{}", key(&other)), 200).await;
    assert_eq!(
        c.refused(
            "PATCH",
            &format!("blood-donors/{}", key(&other)),
            json!({"last_donation_date":day(-40),"reason":"Updated details"}),
            rev(&fresh),
            409
        )
        .await,
        "DONOR_COOLDOWN"
    );
    // Explicit historical flag on a past date allows it and audits the reason; today is still refused.
    c.send(
        "PATCH",
        &format!("blood-donors/{}", key(&other)),
        json!({"last_donation_date":day(-40),"historical":true,"reason":"Gave at the district hospital"}),
        rev(&fresh),
        200,
    )
    .await;
    assert_eq!(
        count(&db, "SELECT count(*) FROM audit_logs WHERE reason LIKE 'Old donation entered within 90 days%district hospital'").await,
        1
    );
    let after_edit = c.get(&format!("blood-donors/{}", key(&other)), 200).await;
    assert_eq!(
        c.refused(
            "PATCH",
            &format!("blood-donors/{}", key(&other)),
            json!({"last_donation_date":day(0),"historical":true,"reason":"Today is not old"}),
            rev(&after_edit),
            409
        )
        .await,
        "DONOR_COOLDOWN"
    );
}

#[tokio::test]
async fn arranged_blood_stays_on_donation_and_is_released_on_deferral_and_archive() {
    let (c, _dir, p, db) = Client::fixture().await;
    let arrange = |c: &Client, booking: Value, donor: Value| {
        let c = c.clone_ref();
        async move {
            let committed = c
                .send(
                    "POST",
                    &format!("demand/{}/arrangement", key(&booking)),
                    json!({"arrangement_status":"donor_committed","assigned_donor_id":key(&donor)}),
                    rev(&booking),
                    200,
                )
                .await;
            c.send(
                "POST",
                &format!("demand/{}/arrangement", key(&booking)),
                json!({"arrangement_status":"blood_arranged"}),
                rev(&committed),
                200,
            )
            .await
        }
    };
    let booking = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    let d = c.donor(&p, "A+").await;
    arrange(&c, booking.clone(), d.clone()).await;
    // A donation by the arranged donor keeps the arrangement.
    c.post(
        "blood-donations",
        json!({"donor_id":key(&d),"donated_on":day(0)}),
        201,
    )
    .await;
    let row = &c.get("demand/A%2B/children", 200).await[0];
    assert_eq!(row["arrangement_status"], "blood_arranged");
    assert_eq!(row["assigned_donor_id"], d["id"]);
    // Deferring that donor releases it to pending with no donor, audited.
    let fresh = c.get(&format!("blood-donors/{}", key(&d)), 200).await;
    c.send(
        "POST",
        &format!("blood-donors/{}/status", key(&d)),
        json!({"status":"temporarily_deferred","reason":"Synthetic illness"}),
        rev(&fresh),
        200,
    )
    .await;
    let row = &c.get("demand/A%2B/children", 200).await[0];
    assert_eq!(row["arrangement_status"], "pending");
    assert!(row["assigned_donor_id"].is_null());
    assert_eq!(audit_reason(&db, key(&booking), "Donor deferred").await, 1);
    // Archiving an arranged donor releases too.
    let e = c.donor(&p, "A+").await;
    let pending = c.get(&format!("transfusions/{}", key(&booking)), 200).await;
    arrange(&c, pending, e.clone()).await;
    let fresh = c.get(&format!("blood-donors/{}", key(&e)), 200).await;
    c.send(
        "DELETE",
        &format!("blood-donors/{}", key(&e)),
        json!({"reason":"Moved abroad"}),
        rev(&fresh),
        200,
    )
    .await;
    let row = &c.get("demand/A%2B/children", 200).await[0];
    assert_eq!(row["arrangement_status"], "pending");
    assert_eq!(audit_reason(&db, key(&booking), "Donor archived").await, 1);
}

#[tokio::test]
async fn demand_counts_bags_from_ml_and_takes_a_compatible_donor_with_a_note() {
    let (c, _dir, p, db) = Client::fixture().await;
    c.post("transfusions", json!({"patient_id":p,"performed_on":day(-20),"facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":450,"unit":"ml","reaction":"none","next_due_on":day(5)}), 201).await;
    let row = &c.get("demand/A%2B/children", 200).await[0];
    assert_eq!(
        (row["bags"].clone(), row["estimated"].clone()),
        (json!(2), json!(true))
    );
    let booking = c
        .get(&format!("transfusions/{}", s(&row["transfusion_id"])), 200)
        .await;
    let universal = c.donor(&p, "O-").await;
    let wrong = c.donor(&p, "B+").await;
    let commit = |d: &Value, reason: Option<&str>| json!({"arrangement_status":"donor_committed","assigned_donor_id":key(d),"reason":reason});
    let path = format!("demand/{}/arrangement", key(&booking));
    c.send(
        "POST",
        &path,
        commit(&wrong, Some("Synthetic")),
        rev(&booking),
        409,
    )
    .await;
    assert_eq!(
        c.refused("POST", &path, commit(&universal, None), rev(&booking), 422)
            .await,
        "GROUP_NOTE_REQUIRED"
    );
    let done = c
        .send(
            "POST",
            &path,
            commit(&universal, Some("No A+ donor this week")),
            rev(&booking),
            200,
        )
        .await;
    assert_eq!(done["assigned_donor_id"], universal["id"]);
    assert_eq!(
        audit_reason(
            &db,
            key(&booking),
            "Compatible donor of group O- for a child of group A+: No A+ donor this week"
        )
        .await,
        1
    );
    // The arranged step accepts the compatible donor too.
    c.send(
        "POST",
        &path,
        json!({"arrangement_status":"blood_arranged"}),
        rev(&done),
        200,
    )
    .await;
    // Nearby donors list other compatible groups only when asked, after the child's own group.
    let own = c.donor(&p, "A+").await;
    let spare = c.donor(&p, "O+").await;
    let list = c
        .get(&format!("demand/A%2B/donors?patient_id={p}"), 200)
        .await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    let wide = c
        .get(
            &format!("demand/A%2B/donors?patient_id={p}&compatible=true"),
            200,
        )
        .await;
    let ids: Vec<_> = wide
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["id"].clone())
        .collect();
    assert_eq!(ids, vec![own["id"].clone(), spare["id"].clone()]);
    for (d, r, ok) in [
        ("O-", "AB+", true),
        ("A-", "A+", true),
        ("A+", "A-", false),
        ("AB+", "AB-", false),
        ("B-", "AB-", true),
        ("B+", "A+", false),
    ] {
        assert_eq!(
            thalas::modules::demand::service::compatible(d, r),
            ok,
            "{d}->{r}"
        );
    }
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

#[tokio::test]
async fn zakat_needs_an_eligible_family_or_a_reason() {
    let (c, _dir, p, db) = Client::fixture().await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let mut pay = payment(&p, key(cash));
    pay["auto_post"] = json!(false);
    pay["zakat_reason"] = Value::Null;
    assert_eq!(
        c.refused("POST", "aid", pay.clone(), "", 409).await,
        "ZAKAT_NOT_ELIGIBLE"
    );
    pay["zakat_reason"] = json!("Committee approved for this family");
    let aid = c.post("aid", pay.clone(), 201).await;
    assert_eq!(
        audit_reason(&db, key(&aid), "Zakat given to a family that is not Zakat eligible (partly supported): Committee approved%").await,
        1
    );
    // General fund needs nothing.
    pay["fund"] = json!("general");
    pay["zakat_reason"] = Value::Null;
    c.post("aid", pay, 201).await;
    // Zakat medicine follows the same rule.
    let m = c.item("Zakat demo", 1).await;
    let b = c.receive(&m, 200, 20, "purchased").await;
    let mut give = issue(&p, &b, 2);
    give["funding"] = json!("zakat");
    assert_eq!(
        c.refused("POST", "issues", give.clone(), "", 409).await,
        "ZAKAT_NOT_ELIGIBLE"
    );
    assert_eq!(
        c.get(&format!("stock-batches/{}", key(&b)), 200).await["remaining"],
        20
    );
    give["zakat_reason"] = json!("Emergency, committee informed");
    let issued = c.post("issues", give, 201).await;
    assert_eq!(
        audit_reason(&db, key(&issued), "Zakat given%Emergency%").await,
        1
    );
    // An eligible family needs no reason.
    sqlx::query("UPDATE families SET tier='zakat_eligible'")
        .execute(&db)
        .await
        .unwrap();
    let mut eligible = issue(&p, &b, 1);
    eligible["funding"] = json!("zakat");
    c.post("issues", eligible, 201).await;
}

#[tokio::test]
async fn deceased_or_transferred_child_keeps_no_open_plans_and_prints_no_next_dates() {
    let (c, _dir, p, db) = Client::fixture().await;
    let booking = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(5)}), 201)
        .await;
    let d = c.donor(&p, "A+").await;
    assert_eq!(c.reserve(key(&booking), rev(&booking), key(&d)).await, 200);
    let checkup = c.post("consultations", json!({"patient_id":p,"scheduled_on":day(10),"status":"scheduled","doctor":"Demo","facility":"Centre","purpose":"Review"}), 201).await;
    let profile = c.get(&format!("patients/{p}"), 200).await;
    assert_eq!(profile["next_due"], day(5));
    assert_eq!(profile["next_checkup"], day(10));
    let child = &profile["patient"];
    c.send(
        "POST",
        &format!("patients/{p}/lifecycle"),
        json!({"lifecycle_status":"deceased","status_date":day(0),"status_note":"Synthetic note"}),
        rev(child),
        200,
    )
    .await;
    let t = c.get(&format!("transfusions/{}", key(&booking)), 200).await;
    assert!(!t["cancelled_at"].is_null());
    assert_eq!(
        t["cancel_reason"],
        "Child moved, stopped or died: Child died"
    );
    assert!(t["assigned_donor_id"].is_null());
    assert_eq!(
        c.get(&format!("blood-donors/{}", key(&d)), 200).await["reserved"],
        Value::Null
    );
    assert_eq!(
        audit_reason(&db, key(&booking), "Booking cancelled: Child died").await,
        1
    );
    assert_eq!(
        audit_reason(
            &db,
            key(&checkup),
            "Scheduled checkup cancelled: Child died"
        )
        .await,
        1
    );
    let after = c.get(&format!("patients/{p}"), 200).await;
    assert!(after["next_due"].is_null() && after["next_checkup"].is_null());
    let print = c.get(&format!("patients/{p}/print"), 200).await;
    assert!(print["sections"]["next_due"].is_null() && print["sections"]["next_checkup"].is_null());
    // Completed BMT keeps history but closes open plans.
    let village = after["patient"]["village_id"].clone();
    let family = after["patient"]["family_id"].clone();
    let other = c.post("patients", json!({"patient":{"full_name":"Synthetic BMT","dob":"2016-05-01","gender":"male","blood_group":"A+","address":"Synthetic","village_id":village,"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"id":family},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,"financial_assistance":false},"media_ids":[]}), 201).await;
    let o = key(&other).to_string();
    c.post("transfusions", json!({"patient_id":o,"due_on":day(7)}), 201)
        .await;
    let cat = &c.get("lab-test-types", 200).await[0]["id"];
    let order = c
        .post(
            "lab-orders",
            json!({"patient_id":o,"test_type_id":cat,"due_on":day(3)}),
            201,
        )
        .await;
    let fresh = c.get(&format!("patients/{o}"), 200).await;
    c.send(
        "POST",
        &format!("patients/{o}/lifecycle"),
        json!({"lifecycle_status":"completed_bmt","status_date":day(0),"status_note":"Synthetic"}),
        rev(&fresh["patient"]),
        200,
    )
    .await;
    let bmt = c.get(&format!("patients/{o}"), 200).await;
    assert!(bmt["next_due"].is_null());
    assert_eq!(
        count(
            &db,
            &format!(
                "SELECT count(*) FROM transfusions WHERE patient_id='{o}' AND cancelled_at IS NULL"
            )
        )
        .await,
        0
    );
    assert_eq!(
        count(
            &db,
            &format!(
                "SELECT count(*) FROM lab_orders WHERE patient_id='{o}' AND deleted_at IS NULL"
            )
        )
        .await,
        0
    );
    assert_eq!(
        audit_reason(&db, key(&order), "Child completed treatment / BMT").await,
        1
    );
}

#[tokio::test]
async fn overdue_pledges_count_catch_up_payments_in_the_checked_month() {
    let (c, _dir, _, _) = Client::fixture().await;
    let d = c.post("financial-donors", json!({"name":"Catch-up giver","kind":"monthly","pledge_paisa":5000,"pledge_start":"2024-01-15"}), 201).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    let path = format!("pledges/overdue?month=2024-03&donor_id={}", key(&d));
    // January and February are due by March; nothing paid yet.
    let due = c.get(&path, 200).await;
    assert_eq!(
        (due[0]["due_paisa"].clone(), due[0]["paid_paisa"].clone()),
        (json!(10000), json!(0))
    );
    // A payment on 10 January (before the 15th start day) counts for January.
    c.post("donations", json!({"donor_id":key(&d),"amount_paisa":5000,"fund":"general","method":"cash","received_on":"2024-01-10","account_id":key(cash)}), 201).await;
    assert_eq!(c.get(&path, 200).await[0]["paid_paisa"], 5000);
    // A catch-up on 3 March clears February for the March check.
    c.post("donations", json!({"donor_id":key(&d),"amount_paisa":5000,"fund":"general","method":"cash","received_on":"2024-03-03","account_id":key(cash)}), 201).await;
    assert_eq!(c.get(&path, 200).await, json!([]));
    // The February check still sees February's position at the end of February.
    let feb = c
        .get(
            &format!("pledges/overdue?month=2024-02&donor_id={}", key(&d)),
            200,
        )
        .await;
    assert_eq!(feb, json!([]));
    let apr = c
        .get(
            &format!("pledges/overdue?month=2024-05&donor_id={}", key(&d)),
            200,
        )
        .await;
    assert_eq!(
        (apr[0]["due_paisa"].clone(), apr[0]["paid_paisa"].clone()),
        (json!(20000), json!(10000))
    );
}

#[tokio::test]
async fn resigned_staff_with_marks_are_paid_codes_never_repeat_and_marks_come_back() {
    let (c, _dir, _, db) = Client::fixture().await;
    let staff = |name: &str, cnic: &str, status: &str| json!({"name":name,"phone":"000","cnic":cnic,"designation":"Demo","address":"Test","joined_on":"2024-01-01","base_paisa":100000,"status":status});
    let a = c
        .post(
            "staff",
            staff("Synthetic one", "0000000000010", "active"),
            201,
        )
        .await;
    let b = c
        .post(
            "staff",
            staff("Synthetic two", "0000000000011", "active"),
            201,
        )
        .await;
    assert_eq!(
        (a["staff_code"].clone(), b["staff_code"].clone()),
        (json!("STF-0001"), json!("STF-0002"))
    );
    // A code given out of order (an import or an earlier version) is never repeated.
    sqlx::query("UPDATE staff SET staff_code='STF-0007' WHERE id=?")
        .bind(key(&b))
        .execute(&db)
        .await
        .unwrap();
    let n = c
        .post(
            "staff",
            staff("Synthetic three", "0000000000012", "active"),
            201,
        )
        .await;
    assert_eq!(n["staff_code"], "STF-0008");
    let gone = c
        .post(
            "staff",
            staff("Synthetic resigned", "0000000000013", "resigned"),
            201,
        )
        .await;
    // The resigned member worked part of May; the one who left earlier did not.
    let mark = |id: &str, day: &str| json!({"staff_id":id,"work_date":day,"status":"present"});
    c.send(
        "PUT",
        "attendance",
        json!({"month":"2024-05","entries":[mark(key(&gone),"2024-05-20"),mark(key(&a),"2024-05-20")]}),
        "",
        200,
    )
    .await;
    // A mark removed earlier comes back live when marked again.
    sqlx::query("UPDATE staff_attendance SET deleted_at='t' WHERE staff_id=?")
        .bind(key(&a))
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(
        c.get(
            &format!("attendance?month=2024-05&staff_id={}", key(&a)),
            200
        )
        .await,
        json!([])
    );
    c.send(
        "PUT",
        "attendance",
        json!({"month":"2024-05","entries":[mark(key(&a),"2024-05-20")]}),
        "",
        200,
    )
    .await;
    let back = c
        .get(
            &format!("attendance?month=2024-05&staff_id={}", key(&a)),
            200,
        )
        .await;
    assert_eq!(back.as_array().unwrap().len(), 1);
    let cash = &c.get("payment-accounts", 200).await[0];
    let run = c
        .post(
            "payroll-runs",
            json!({"month":"2024-05","account_id":key(cash)}),
            201,
        )
        .await;
    let items = c
        .get(&format!("payroll-runs/{}/items", key(&run)), 200)
        .await;
    let names: Vec<_> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["name"].as_str().unwrap().to_string())
        .collect();
    assert!(
        names.contains(&"Synthetic resigned".to_string()),
        "{names:?}"
    );
    assert_eq!(names.len(), 4);
    // A month without their marks leaves them out.
    let june = c
        .post(
            "payroll-runs",
            json!({"month":"2024-06","account_id":key(cash)}),
            201,
        )
        .await;
    let items = c
        .get(&format!("payroll-runs/{}/items", key(&june)), 200)
        .await;
    assert_eq!(items.as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn retired_catalog_names_come_back_on_add_with_their_history() {
    let (c, _dir, _, db) = Client::fixture().await;
    let retire = |path: String, rev: String| {
        let c = c.clone_ref();
        async move {
            c.send(
                "POST",
                &format!("{path}/retire"),
                json!({"reason":"Not used"}),
                &rev,
                200,
            )
            .await
        }
    };
    for (path, body) in [
        ("accounts", json!({"name":"Synthetic bank","kind":"bank"})),
        (
            "expense-categories",
            json!({"name":"Synthetic supplies","classification":"patient","zakat_allowed":true}),
        ),
        (
            "medicines",
            json!({"name":"Synthetic syrup","strength":"5 mg","unit":"ml","low_threshold":3}),
        ),
        ("lab-test-types", json!({"name":"Synthetic panel"})),
    ] {
        let first = c.post(path, body.clone(), 201).await;
        retire(format!("{path}/{}", key(&first)), rev(&first).to_string()).await;
        c.get(&format!("{path}/{}", key(&first)), 404).await;
        let again = c.post(path, body.clone(), 201).await;
        assert_eq!(again["id"], first["id"], "{path}");
        assert_eq!(
            count(&db, &format!("SELECT count(*) FROM audit_logs WHERE record_id='{}' AND action='RESTORE' AND reason LIKE 'Added again under the same name%'", key(&first))).await,
            1,
            "{path}"
        );
        // A second add of a live name is still a conflict.
        c.post(path, body, 409).await;
    }
    // Different settings under a retired name: refused rather than changing the old record.
    let first = c
        .post(
            "accounts",
            json!({"name":"Synthetic till","kind":"cash_in_hand"}),
            201,
        )
        .await;
    retire(format!("accounts/{}", key(&first)), rev(&first).to_string()).await;
    assert_eq!(
        c.refused(
            "POST",
            "accounts",
            json!({"name":"Synthetic till","kind":"bank"}),
            "",
            409
        )
        .await,
        "RETIRED_DIFFERENT"
    );
    // The same for an expense category with another classification or Zakat setting.
    let first = c
        .post(
            "expense-categories",
            json!({"name":"Synthetic fuel","classification":"patient","zakat_allowed":true}),
            201,
        )
        .await;
    retire(
        format!("expense-categories/{}", key(&first)),
        rev(&first).to_string(),
    )
    .await;
    for other in [
        json!({"name":"Synthetic fuel","classification":"patient","zakat_allowed":false}),
        json!({"name":"Synthetic fuel","classification":"administrative","zakat_allowed":false}),
    ] {
        assert_eq!(
            c.refused("POST", "expense-categories", other, "", 409)
                .await,
            "RETIRED_DIFFERENT"
        );
    }
    // The retired category kept its settings, and a live name stays the plain conflict.
    let kept: (String, i64) = sqlx::query_as(
        "SELECT classification,zakat_allowed FROM expense_categories WHERE name='Synthetic fuel'",
    )
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(kept, ("patient".into(), 1));
    c.post(
        "accounts",
        json!({"name":"Synthetic live till","kind":"bank"}),
        201,
    )
    .await;
    assert_eq!(
        c.refused(
            "POST",
            "accounts",
            json!({"name":"Synthetic live till","kind":"cash_in_hand"}),
            "",
            409
        )
        .await,
        "CONFLICT"
    );
}

#[tokio::test]
async fn super_admin_resets_a_forgotten_password_with_the_recovery_key() {
    use thalas::core::backup::{Config, Runtime};
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let mut app = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ab".repeat(32)).unwrap(),
    );
    let recovery: [u8; 32] = [7u8; 32];
    app.backup = std::sync::Arc::new(Runtime::configured(
        Config {
            root: dir.path().into(),
            db_key: "ab".repeat(32),
            recovery,
        },
        Default::default(),
        None,
    ));
    let mut c = Client {
        setup: app.setup.clone(),
        router: thalas::router(app, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    c.post(
        "setup",
        json!({"username":"admin","password":"synthetic-1234","role":"super_admin"}),
        201,
    )
    .await;
    c.token = c
        .post(
            "auth/login",
            json!({"username":"admin","password":"synthetic-1234"}),
            200,
        )
        .await["token"]
        .as_str()
        .unwrap()
        .into();
    c.post(
        "users",
        json!({"username":"manager-one","password":"synthetic-only-123","role":"manager"}),
        201,
    )
    .await;
    let key_text = hex::encode(recovery);
    let grouped: String = key_text
        .as_bytes()
        .chunks(4)
        .map(|c| std::str::from_utf8(c).unwrap().to_uppercase())
        .collect::<Vec<_>>()
        .join("-");
    let recover =
        |user: &str, k: &str, pw: &str| json!({"username":user,"recovery_key":k,"new_password":pw});
    // Wrong key, a manager, an unknown user and a short password are all refused.
    let wrong = hex::encode([8u8; 32]);
    assert_eq!(
        c.refused(
            "POST",
            "auth/recover",
            recover("admin", &wrong, "new-synthetic-pass"),
            "",
            401
        )
        .await,
        "UNAUTHENTICATED"
    );
    assert_eq!(
        c.refused(
            "POST",
            "auth/recover",
            recover("manager-one", &key_text, "new-synthetic-pass"),
            "",
            401
        )
        .await,
        "UNAUTHENTICATED"
    );
    c.post(
        "auth/recover",
        recover("nobody", &key_text, "new-synthetic-pass"),
        401,
    )
    .await;
    c.post("auth/recover", recover("admin", &key_text, "short"), 400)
        .await;
    assert_eq!(
        count(&db, "SELECT count(*) FROM audit_logs WHERE reason LIKE 'Password reset with the recovery key refused%'").await,
        1
    );
    // The printed key may be typed in groups with dashes and in capitals.
    let done = c
        .post(
            "auth/recover",
            recover("admin", &grouped, "new-synthetic-pass"),
            200,
        )
        .await;
    assert_eq!(done["reset"], true);
    // Every session of the account is signed out; the new password signs in, the old does not.
    c.get("auth/me", 401).await;
    c.post(
        "auth/login",
        json!({"username":"admin","password":"synthetic-1234"}),
        401,
    )
    .await;
    c.post(
        "auth/login",
        json!({"username":"admin","password":"new-synthetic-pass"}),
        200,
    )
    .await;
    assert_eq!(
        count(&db, "SELECT count(*) FROM audit_logs WHERE reason='Password reset with the clinic recovery key'").await,
        1
    );
    // Rate limited per account like sign-in.
    let mut codes = vec![];
    for _ in 0..6 {
        let (code, _) = c
            .keyed(
                "auth/recover",
                &recover("admin", &wrong, "new-synthetic-pass"),
                &id(),
            )
            .await;
        codes.push(code);
    }
    assert_eq!(codes.last(), Some(&429), "{codes:?}");
    // Recovery tries are counted apart from sign-in: 60 of them in a minute (the most the
    // shared count allowed before) leave signing in open.
    for n in 0..12 {
        for _ in 0..5 {
            c.keyed(
                "auth/recover",
                &recover(&format!("synthetic{n}"), &wrong, "new-synthetic-pass"),
                &id(),
            )
            .await;
        }
    }
    let (code, _) = c
        .keyed(
            "auth/recover",
            &recover("synthetic-other", &wrong, "new-synthetic-pass"),
            &id(),
        )
        .await;
    assert_eq!(code, 429);
    c.post(
        "auth/login",
        json!({"username":"admin","password":"new-synthetic-pass"}),
        200,
    )
    .await;
}

#[tokio::test]
async fn recovery_without_a_configured_key_is_not_available() {
    let (c, _dir, _, _) = Client::fixture().await;
    c.post(
        "auth/recover",
        json!({"username":"staff","recovery_key":"00","new_password":"new-synthetic-pass"}),
        503,
    )
    .await;
}

#[tokio::test]
async fn a_locked_session_is_refused_until_unlocked_or_signed_out() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let state = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().to_owned(), &"ab".repeat(32)).unwrap(),
    );
    let mut c = Client {
        setup: state.setup.clone(),
        router: thalas::router(state, "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    let seed = json!({"username":"lockadmin","password":"synthetic-example","role":"super_admin"});
    c.post("setup", seed, 201).await;
    let login = json!({"username":"lockadmin","password":"synthetic-example"});
    let first = c.post("auth/login", login.clone(), 200).await;
    let second = c.post("auth/login", login, 200).await;
    c.token = first["token"].as_str().unwrap().into();
    c.get("auth/me", 200).await;
    c.post("auth/lock", json!({}), 200).await;
    // Locking again is harmless; everything else answers LOCKED, including token refresh.
    c.post("auth/lock", json!({}), 200).await;
    assert_eq!(
        c.refused("GET", "auth/me", Value::Null, "", 401).await,
        "LOCKED"
    );
    assert_eq!(
        c.refused("GET", "backup/status", Value::Null, "", 401)
            .await,
        "LOCKED"
    );
    assert_eq!(
        c.refused("POST", "auth/refresh", json!({}), "", 401).await,
        "LOCKED"
    );
    // Another session of the same account is not locked.
    let other = Client {
        setup: c.setup.clone(),
        router: c.router.clone(),
        token: second["token"].as_str().unwrap().into(),
    };
    other.get("auth/me", 200).await;
    sqlx::query("CREATE TRIGGER refuse_unlock BEFORE INSERT ON audit_logs WHEN NEW.reason='Screen unlocked' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END").execute(&db).await.unwrap();
    c.post("auth/unlock", json!({"password":"synthetic-example"}), 500)
        .await;
    sqlx::query("DROP TRIGGER refuse_unlock")
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(
        c.refused("GET", "auth/me", Value::Null, "", 401).await,
        "LOCKED"
    );
    // A wrong password keeps it locked.
    assert_eq!(
        c.refused(
            "POST",
            "auth/unlock",
            json!({"password":"wrong-password"}),
            "",
            401
        )
        .await,
        "UNAUTHENTICATED"
    );
    assert_eq!(
        c.refused("GET", "auth/me", Value::Null, "", 401).await,
        "LOCKED"
    );
    c.post("auth/unlock", json!({"password":"synthetic-example"}), 200)
        .await;
    c.get("auth/me", 200).await;
    // Locked, then signed out: the session is gone, not just locked.
    c.post("auth/lock", json!({}), 200).await;
    c.post("auth/logout", json!({}), 200).await;
    assert_eq!(
        c.refused("GET", "auth/me", Value::Null, "", 401).await,
        "UNAUTHENTICATED"
    );
    assert_eq!(
        c.refused(
            "POST",
            "auth/unlock",
            json!({"password":"synthetic-example"}),
            "",
            401
        )
        .await,
        "UNAUTHENTICATED"
    );
    let audited: Vec<String> = sqlx::query_scalar(
        "SELECT reason FROM audit_logs WHERE module='auth' AND reason LIKE 'Screen%' ORDER BY created_at",
    )
    .fetch_all(&db)
    .await
    .unwrap();
    assert_eq!(
        audited,
        ["Screen locked", "Screen unlocked", "Screen locked"]
    );
    // Unlock attempts are rate limited like sign-in: twelve a minute per account (three were used, including the failed audit).
    c.token = other.token.clone();
    c.post("auth/lock", json!({}), 200).await;
    let wrong = json!({"password":"wrong-password"});
    for _ in 0..9 {
        c.refused("POST", "auth/unlock", wrong.clone(), "", 401)
            .await;
    }
    assert_eq!(
        c.refused("POST", "auth/unlock", wrong, "", 429).await,
        "RATE_LIMITED"
    );
}

#[tokio::test]
async fn locked_sessions_are_pruned_on_revocation_and_expiry() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let app = App::new(
        db.clone(),
        LocalFsStorage::new(dir.path().into(), &"ef".repeat(32)).unwrap(),
    );
    let mut c = Client {
        setup: app.setup.clone(),
        router: thalas::router(app.clone(), "localhost".into(), "http://localhost:5173"),
        token: String::new(),
    };
    let seed = json!({"username":"pruneadmin","password":"synthetic-example","role":"super_admin"});
    c.post("setup", seed, 201).await;
    let login = json!({"username":"pruneadmin","password":"synthetic-example"});
    let s1 = c.post("auth/login", login.clone(), 200).await;
    c.token = s1["token"].as_str().unwrap().into();
    c.post("auth/lock", json!({}), 200).await;
    assert_eq!(app.locked.lock().unwrap().len(), 1);
    // Revoking via password change removes the locked session.
    let s2 = c.post("auth/login", login, 200).await;
    c.token = s2["token"].as_str().unwrap().into();
    c.post(
        "auth/password",
        json!({"current_password":"synthetic-example","new_password":"synthetic-example-2"}),
        200,
    )
    .await;
    assert_eq!(app.locked.lock().unwrap().len(), 0);
    // Expiring a locked session and calling any auth route removes it immediately.
    let login2 = json!({"username":"pruneadmin","password":"synthetic-example-2"});
    let s3 = c.post("auth/login", login2.clone(), 200).await;
    c.token = s3["token"].as_str().unwrap().into();
    c.post("auth/lock", json!({}), 200).await;
    assert_eq!(app.locked.lock().unwrap().len(), 1);
    sqlx::query("UPDATE sessions SET expires_at='2020-01-01T00:00:00.000000Z'")
        .execute(&db)
        .await
        .unwrap();
    c.get("auth/me", 401).await;
    assert_eq!(app.locked.lock().unwrap().len(), 0);
    // An expired locked session that is never used again is pruned on the next lock.
    let s4 = c.post("auth/login", login2.clone(), 200).await;
    c.token = s4["token"].as_str().unwrap().into();
    c.post("auth/lock", json!({}), 200).await;
    sqlx::query("UPDATE sessions SET expires_at='2020-01-01T00:00:00.000000Z'")
        .execute(&db)
        .await
        .unwrap();
    let s5 = c.post("auth/login", login2, 200).await;
    c.token = s5["token"].as_str().unwrap().into();
    c.post("auth/lock", json!({}), 200).await;
    assert_eq!(app.locked.lock().unwrap().len(), 1);
}

impl Client {
    /// Every page of a list, following next_cursor; also checks no row repeats.
    async fn every_page(&self, path: &str) -> Vec<Value> {
        let mut rows: Vec<Value> = vec![];
        let mut cursor: Option<String> = None;
        loop {
            let sep = if path.contains('?') { '&' } else { '?' };
            let url = match &cursor {
                Some(c) => format!("{path}{sep}cursor={c}"),
                None => path.to_string(),
            };
            let (code, body) = self.envelope(&url).await;
            assert_eq!(code, 200, "{url} {body}");
            rows.extend(body["data"].as_array().unwrap().iter().cloned());
            match body["meta"]["next_cursor"].as_str() {
                Some(c) => cursor = Some(c.to_string()),
                None => break,
            }
        }
        let mut ids: Vec<&str> = rows.iter().map(|r| r["id"].as_str().unwrap()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), rows.len(), "{path}: a row repeated across pages");
        rows
    }
}

/// AG 5.1: donors, one donor's donations and families are filtered, searched and paged in SQL
/// (q and limit serve the pickers). Pages follow each other without gaps or repeats.
#[tokio::test]
async fn donor_donation_and_family_lists_page_and_search_in_sql() {
    let (c, _dir, p, db) = Client::fixture().await;
    let village = c.get(&format!("patients/{p}"), 200).await["patient"]["village_id"]
        .as_str()
        .unwrap()
        .to_string();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='staff'")
        .fetch_one(&db)
        .await
        .unwrap();
    let groups = ["A+", "B-", "O+"];
    let recent = (chrono::Utc::now() - chrono::Duration::days(10))
        .date_naive()
        .to_string();
    let mut donors = vec![];
    for i in 0..260 {
        let k = id();
        let name = if i % 5 == 0 {
            format!("Kamran Ali {i:03}")
        } else {
            format!("Bilal Khan {i:03}")
        };
        let status = if i % 13 == 0 {
            "temporarily_deferred"
        } else {
            "eligible"
        };
        // Several donors share a creation time, so the id breaks the tie.
        let created = format!("2026-01-01T00:{:02}:00.000000Z", i / 3);
        sqlx::query("INSERT INTO blood_donors(id,created_by,created_at,updated_at,name,blood_group,phone,village_id,dob,gender,status,reason,last_donation_date) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,'1990-01-01','male',?8,?9,?10)")
            .bind(&k).bind(&actor).bind(&created).bind(&name).bind(groups[i % 3]).bind(format!("0300{i:07}"))
            .bind(&village).bind(status).bind((status != "eligible").then_some("Synthetic"))
            .bind((i % 4 == 0).then_some(&recent))
            .execute(&db).await.unwrap();
        donors.push((k, created, name, groups[i % 3], status, i % 4 == 0));
    }
    let mut newest = donors.clone();
    newest.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let ids = |rows: &[Value]| {
        rows.iter()
            .map(|r| r["id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    // Every donor, newest first, at the default and the largest page size.
    for size in ["", "?limit=100"] {
        let all = c.every_page(&format!("blood-donors{size}")).await;
        // The fixture may hold donors of its own; ours come in order.
        let ours: Vec<String> = ids(&all)
            .into_iter()
            .filter(|x| donors.iter().any(|d| &d.0 == x))
            .collect();
        assert_eq!(ours, newest.iter().map(|d| d.0.clone()).collect::<Vec<_>>());
    }
    // Search by name (any case) or phone, with a small page as the pickers use.
    let kamran = c.every_page("blood-donors?q=KAMRAN&limit=7").await;
    assert_eq!(kamran.len(), 52);
    assert!(kamran
        .iter()
        .all(|r| r["name"].as_str().unwrap().starts_with("Kamran")));
    let phone = c.get("blood-donors?q=03000000017&limit=25", 200).await;
    assert_eq!(phone.as_array().unwrap().len(), 1);
    assert_eq!(phone[0]["name"], "Bilal Khan 017");
    // Group and status filters, and donors who can give today.
    let b = c
        .every_page("blood-donors?blood_group=B-&status=eligible&limit=50")
        .await;
    let expected = donors
        .iter()
        .filter(|d| d.3 == "B-" && d.4 == "eligible")
        .count();
    assert_eq!(b.len(), expected);
    let today = c
        .every_page("blood-donors?eligible_today=true&q=khan&limit=100")
        .await;
    let expected = donors
        .iter()
        .filter(|d| d.2.contains("Khan") && d.4 == "eligible" && !d.5)
        .count();
    assert_eq!(today.len(), expected);
    assert!(today
        .iter()
        .all(|r| r["ready"] == true && r["reserved"].is_null()));
    // A cursor belongs to its filters; a tampered or foreign one is refused.
    let (_, first) = c.envelope("blood-donors?q=khan&limit=5").await;
    let cursor = first["meta"]["next_cursor"].as_str().unwrap();
    assert_eq!(
        c.refused(
            "GET",
            &format!("blood-donors?q=kamran&limit=5&cursor={cursor}"),
            Value::Null,
            "",
            400
        )
        .await,
        "INVALID_CURSOR"
    );
    assert_eq!(
        c.refused(
            "GET",
            &format!("blood-donors?q={}", "x".repeat(101)),
            Value::Null,
            "",
            400
        )
        .await,
        "INVALID_INPUT"
    );
    // One donor's donations, newest first, a page at a time; another donor's never mix in.
    let (one, other) = (&newest[0].0, &newest[1].0);
    for n in 0..30 {
        for (donor, offset) in [(one, 0), (other, 400)] {
            let on = (chrono::NaiveDate::from_ymd_opt(2020, 1, 1).unwrap()
                + chrono::Duration::days(100 * n + offset))
            .to_string();
            sqlx::query("INSERT INTO blood_donations(id,created_by,created_at,updated_at,donor_id,donated_on) VALUES(?1,?2,?3,?3,?4,?5)")
                .bind(id()).bind(&actor).bind(format!("2026-02-01T00:00:{n:02}.000000Z")).bind(donor).bind(on)
                .execute(&db).await.unwrap();
        }
    }
    let history = c
        .every_page(&format!("blood-donations?donor_id={one}&limit=7"))
        .await;
    assert_eq!(history.len(), 30);
    assert!(history.iter().all(|r| r["donor_id"] == one.as_str()));
    let dates: Vec<&str> = history
        .iter()
        .map(|r| r["donated_on"].as_str().unwrap())
        .collect();
    assert!(dates.windows(2).all(|w| w[0] > w[1]));
    let ranged = c
        .every_page(&format!(
            "blood-donations?donor_id={one}&from=2021-01-01&to=2022-12-31"
        ))
        .await;
    assert!(
        !ranged.is_empty()
            && ranged
                .iter()
                .all(|r| ("2021-01-01".."2023-01-01").contains(&r["donated_on"].as_str().unwrap()))
    );
    // Families: code descending, searched by father's name, code or CNIC.
    for i in 0..80 {
        sqlx::query("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_cnic,father_alive,income_paisa,members,earners,affected_children,housing,tier) VALUES(?1,'t','t',?2,?3,?4,?5,1,0,3,1,1,'rented','partial')")
            .bind(id()).bind(&actor).bind(format!("SF-{i:04}")).bind(if i % 4 == 0 { "Tariq Mehmood" } else { "Imran Shah" })
            .bind(format!("12345-{i:07}-1"))
            .execute(&db).await.unwrap();
    }
    let all = c.every_page("families?limit=9").await;
    let codes: Vec<&str> = all
        .iter()
        .map(|r| r["family_code"].as_str().unwrap())
        .collect();
    assert!(codes.windows(2).all(|w| w[0] > w[1]));
    assert!(codes.len() > 80);
    assert_eq!(c.every_page("families?q=tariq&limit=6").await.len(), 20);
    assert_eq!(c.every_page("families?q=sf-007").await.len(), 10);
    assert_eq!(
        c.get("families?q=12345-0000042", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        c.refused("GET", "families?offset=3", Value::Null, "", 400)
            .await,
        "INVALID_INPUT"
    );
}

/// AG 5.3: the profile screen gets each history list cut to the most recent entries with full
/// counts; the printed file still reads the whole history.
#[tokio::test]
async fn the_profile_summary_carries_counts_and_prints_keep_everything() {
    let (c, _dir, p, db) = Client::fixture().await;
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='staff'")
        .fetch_one(&db)
        .await
        .unwrap();
    for n in 0..130 {
        let on = (chrono::NaiveDate::from_ymd_opt(2015, 1, 1).unwrap()
            + chrono::Duration::days(14 * n))
        .to_string();
        sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,due_on,performed_on,arrangement_status,facility,transfused_group,quantity,unit) VALUES(?1,?2,?2,?3,?4,?5,?5,'pending','Synthetic clinic','B+',1,'units')")
            .bind(id()).bind(format!("2026-03-01T00:00:{:02}.{n:06}Z", n % 60)).bind(&actor).bind(&p).bind(on)
            .execute(&db).await.unwrap();
    }
    // An old registration photo stays on the profile even with more than 100 newer attachments.
    let photo_id = id();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,'2015-01-02T00:00:00.000000Z','2015-01-02T00:00:00.000000Z',?2,?3,?4,'image/png',8,'photo',?5)")
        .bind(&photo_id).bind(&actor).bind(format!("{actor}/{photo_id}.media")).bind("aa".repeat(32)).bind(&p)
        .execute(&db).await.unwrap();
    for n in 0..105 {
        let doc = id();
        sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,?2,?2,?3,?4,?5,'application/pdf',8,'identity',?6)")
            .bind(&doc).bind(format!("2026-04-01T00:00:{:02}.{n:06}Z", n % 60)).bind(&actor).bind(format!("{actor}/{doc}.media")).bind("bb".repeat(32)).bind(&p)
            .execute(&db).await.unwrap();
    }
    let profile = c.get(&format!("patients/{p}"), 200).await;
    let counts = &profile["counts"];
    assert_eq!(counts["recent"], 100);
    assert_eq!(counts["transfusions"], 130);
    assert_eq!(counts["documents"], 106);
    assert_eq!(profile["photo_id"], json!(photo_id));
    let docs = profile["documents"].as_array().unwrap();
    assert!(
        docs.iter().any(|d| d["id"] == photo_id),
        "latest photo must stay out of the 100 document cap"
    );
    // An account without registration access never sees photo_id.
    let restricted = c
        .restricted(&[("profile", "view"), ("registration", "none")])
        .await;
    let limited = restricted.get(&format!("patients/{p}"), 200).await;
    assert!(limited["photo_id"].is_null());
    let kept = profile["transfusions"].as_array().unwrap();
    assert_eq!(kept.len(), 100);
    // The oldest visits are the ones left out.
    assert!(kept
        .iter()
        .all(|t| t["performed_on"].as_str().unwrap() > "2016-02-01"));
    let printed = c.get(&format!("patients/{p}/print"), 200).await;
    assert!(printed.to_string().matches("2015-01-01").count() >= 1);
    // The rest of the history pages from the visit list.
    assert_eq!(
        c.every_page(&format!("transfusions?patient_id={p}&limit=50"))
            .await
            .len(),
        130
    );
}

/// A manager with no access except the listed grants.
async fn only(c: &Client, grants: &[(&str, &str)]) -> Client {
    let mut all: Vec<(&str, &str)> = thalas::core::rbac::MODULES
        .iter()
        .map(|m| (*m, "none"))
        .collect();
    all.extend_from_slice(grants);
    c.restricted(&all).await
}

/// 0.1.10 Home: a booked child arrives, starts in the chair and finishes; each step is audited,
/// refused out of order, on a stale revision or without edit rights, and undone only with a reason.
#[tokio::test]
async fn home_queue_arrive_start_undo_and_donor_arrival() {
    let (c, _dir, p, db) = Client::fixture().await;
    let today = c.get("home/today", 200).await;
    assert_eq!(today["date"], day(0));
    assert_eq!(today["counts"]["booked"], 0);
    assert!(today["next_booking"].is_null());
    let later = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    assert_eq!(
        c.get("home/today", 200).await["next_booking"],
        json!({"date":day(3),"count":1})
    );
    // A booking can still be corrected (the clinic-day times are not part of a correction).
    let later = c
        .send(
            "PATCH",
            &format!("transfusions/{}", key(&later)),
            json!({"due_on":day(4),"reason":"Moved a day"}),
            rev(&later),
            200,
        )
        .await;
    assert_eq!(later["due_on"], day(4));
    // A booking for today puts the child on the queue as not here yet; a cancelled one is not listed.
    c.send(
        "POST",
        &format!("transfusions/{}/cancel", key(&later)),
        json!({"reason":"booked_by_mistake"}),
        rev(&later),
        200,
    )
    .await;
    assert!(c.get("home/today", 200).await["next_booking"].is_null());
    let booking = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(0)}), 201)
        .await;
    let row = &c.get("home/today", 200).await["rows"][0];
    assert_eq!(row["state"], "not_here");
    assert_eq!(row["transfusion_id"], booking["id"]);
    let url = |step: &str| format!("transfusions/{}/{step}", key(&booking));
    // A start needs an arrival; stale revisions and view-only accounts are refused.
    c.send("POST", &url("start"), json!({}), rev(&booking), 409)
        .await;
    c.send("POST", &url("arrive"), json!({}), "old", 412).await;
    let clerk = only(&c, &[("transfusions", "view")]).await;
    clerk
        .send("POST", &url("arrive"), json!({}), rev(&booking), 403)
        .await;
    assert_eq!(clerk.get("home/today", 200).await["counts"]["booked"], 1);
    c.send(
        "POST",
        &url("arrive"),
        json!({"extra":1}),
        rev(&booking),
        400,
    )
    .await;
    let here = c
        .send("POST", &url("arrive"), json!({}), rev(&booking), 200)
        .await;
    assert!(here["arrived_at"].is_string());
    c.send("POST", &url("arrive"), json!({}), rev(&here), 409)
        .await;
    let today = c.get("home/today", 200).await;
    assert_eq!(today["counts"]["waiting"], 1);
    assert_eq!(today["rows"][0]["state"], "waiting");
    // Undo needs a reason; an arrival cannot be undone after the start.
    c.send(
        "POST",
        &url("arrive"),
        json!({"undo":true}),
        rev(&here),
        400,
    )
    .await;
    let chair = c
        .send("POST", &url("start"), json!({}), rev(&here), 200)
        .await;
    assert!(chair["started_at"].is_string());
    assert_eq!(c.get("home/today", 200).await["counts"]["in_chair"], 1);
    c.send(
        "POST",
        &url("arrive"),
        json!({"undo":true,"reason":"Wrong child"}),
        rev(&chair),
        409,
    )
    .await;
    let back = c
        .send(
            "POST",
            &url("start"),
            json!({"undo":true,"reason":"Tapped too early"}),
            rev(&chair),
            200,
        )
        .await;
    assert!(back["started_at"].is_null());
    assert!(back["arrived_at"].is_string());
    // Donor arrival needs a committed donor and edit on demand.
    c.send("POST", &url("donor-arrived"), json!({}), rev(&back), 409)
        .await;
    let d = c.donor(&p, "A+").await;
    assert_eq!(c.reserve(key(&booking), rev(&back), key(&d)).await, 200);
    let held = c.get(&format!("transfusions/{}", key(&booking)), 200).await;
    let desk = only(&c, &[("transfusions", "edit"), ("demand", "view")]).await;
    desk.send("POST", &url("donor-arrived"), json!({}), rev(&held), 403)
        .await;
    let donor_here = c
        .send("POST", &url("donor-arrived"), json!({}), rev(&held), 200)
        .await;
    assert!(donor_here["donor_arrived_at"].is_string());
    let row = &c.get("home/today", 200).await["rows"][0];
    assert_eq!(row["assigned_donor_name"], "Synthetic donor");
    assert!(row["donor_arrived_at"].is_string());
    // Without donor view the donor's name and arrival are left out.
    assert!(clerk.get("home/today", 200).await["rows"][0]["assigned_donor_name"].is_null());
    // Finished: the row moves to done with the Hb series; no further steps on a completed visit.
    let started = c
        .send("POST", &url("start"), json!({}), rev(&donor_here), 200)
        .await;
    let done = c
        .send(
            "POST",
            &url("complete"),
            json!({"performed_on":day(0),"facility":"Demo","transfused_group":"A+","pre_hb":7.2,"quantity":1,"unit":"units","reaction":"none"}),
            rev(&started),
            200,
        )
        .await;
    assert!(done["arrived_at"].is_string() && done["started_at"].is_string());
    c.send(
        "POST",
        &url("arrive"),
        json!({"undo":true,"reason":"x"}),
        rev(&done),
        409,
    )
    .await;
    let today = c.get("home/today", 200).await;
    assert_eq!(today["counts"]["done"], 1);
    assert_eq!(today["rows"][0]["state"], "done");
    assert_eq!(today["rows"][0]["hb_recent"], json!([7.2]));
    assert_eq!(
        count(&db, &format!("SELECT count(*) FROM audit_logs WHERE record_id='{}' AND action='STATUS_CHANGE' AND reason IN ('Arrived','Started in the chair','Started in the chair undone: Tapped too early','Donor arrived')", key(&booking))).await,
        5
    );
    // The schema refuses a start without an arrival even outside the service.
    let other = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(5)}), 201)
        .await;
    assert!(
        sqlx::query("UPDATE transfusions SET started_at='x' WHERE id=?")
            .bind(key(&other))
            .execute(&db)
            .await
            .is_err()
    );
}

/// 0.1.10 Home: settings for the Hb band and ferritin interval, chelation running out, days of
/// stock cover, the 7-day demand by day, the month so far, pledges due and the setup checklist.
#[tokio::test]
async fn home_follow_up_month_setup_and_settings() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let put = |s: Value| json!({"settings":s,"reason":"Doctors' guide"});
    for bad in [
        json!({"hb_target_low_g_dl":"10.5","hb_target_high_g_dl":"9"}),
        json!({"hb_target_low_g_dl":"abc"}),
        json!({"hb_target_low_g_dl":"9","hb_target_high_g_dl":""}),
        json!({"hb_target_high_g_dl":"12","hb_target_low_g_dl":""}),
        json!({"hb_check_low_g_dl":"9","hb_check_high_g_dl":""}),
        json!({"hb_check_high_g_dl":"12","hb_check_low_g_dl":""}),
        json!({"ferritin_every_months":"0"}),
        json!({"ferritin_every_months":"25"}),
        json!({"ferritin_every_months":"three"}),
    ] {
        c.send("PUT", "clinic-settings", put(bad), "", 400).await;
    }
    let viewer = only(&c, &[("alerts", "view"), ("transfusions", "view")]).await;
    viewer
        .send(
            "PUT",
            "clinic-settings",
            put(json!({"ferritin_every_months":"3"})),
            "",
            403,
        )
        .await;
    let set = c
        .send(
            "PUT",
            "clinic-settings",
            put(json!({"hb_target_low_g_dl":"9","hb_target_high_g_dl":"10.5"})),
            "",
            200,
        )
        .await;
    assert_eq!(set["hb_target_high_g_dl"], "10.5");
    assert!(set["ferritin_every_months"].is_null());
    // A chelator issued 25 days ago for 30 days runs out in 5 days; another medicine is not listed.
    let chel = c
        .post(
            "medicines",
            json!({"name":"Deferasirox","strength":"360 mg","unit":"tablet","low_threshold":100}),
            201,
        )
        .await;
    let batch = c.receive(&chel, 200, 120, "purchased").await;
    let mut v = issue(&p, &batch, 30);
    v["issued_on"] = json!(day(-25));
    v["duration_days"] = json!(30);
    c.post("issues", v, 201).await;
    let folic = c.item("Folic acid", 0).await;
    let fb = c.receive(&folic, 200, 10, "purchased").await;
    let mut v = issue(&p, &fb, 1);
    v["issued_on"] = json!(day(-30));
    v["duration_days"] = json!(30);
    c.post("issues", v, 201).await;
    let rows = c.get("home/follow-up", 200).await["rows"].clone();
    let due: Vec<_> = rows
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["source"]["kind"] == "medicine_due")
        .collect();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0]["due_on"], day(5));
    assert_eq!(due[0]["bucket"], "next_7");
    assert_eq!(due[0]["label"], "Deferasirox 360 mg runs out");
    // 90 left after issuing 30 over the 26 days since the first issue: 78 days of cover; low at 100.
    let low = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["bucket"] == "low" && r["medicine_id"] == chel["id"])
        .unwrap();
    assert_eq!(low["days_cover"], 78);
    // Medicines hidden without view; ferritin rows only once the interval is set, from registration.
    assert!(viewer.get("home/follow-up", 200).await["rows"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["source"]["kind"] != "medicine_due" && r["bucket"] != "low"));
    let ferritin = |rows: &Value| {
        rows["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["source"]["kind"] == "lab_interval")
            .count()
    };
    assert_eq!(ferritin(&c.get("home/follow-up", 200).await), 0);
    c.send(
        "PUT",
        "clinic-settings",
        put(json!({"ferritin_every_months":"1"})),
        "",
        200,
    )
    .await;
    // Registered today, so the first test falls due in a month: not yet listed.
    assert_eq!(ferritin(&c.get("home/follow-up", 200).await), 0);
    // Demand for the next 7 days, by day; other windows carry no days.
    c.post("transfusions", json!({"patient_id":p,"due_on":day(2)}), 201)
        .await;
    let week = c.get("demand?window=7", 200).await;
    let a = week
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["group"] == "A+")
        .unwrap();
    assert_eq!(a["by_day"].as_array().unwrap().len(), 7);
    assert_eq!(a["by_day"][0]["date"], day(0));
    assert_eq!(a["by_day"][2]["bags"], a["gross_bags"]);
    assert_eq!(a["by_day"][2]["arranged"], 0);
    assert!(c.get("demand", 200).await[0]["by_day"]
        .as_array()
        .unwrap()
        .is_empty());
    // Month so far: each part only with view on its module.
    let m = c.get("home/month", 200).await;
    assert_eq!(m["month"], day(0)[..7]);
    assert_eq!(m["weekly"].as_array().unwrap().len(), 8);
    assert_eq!(m["hb_mix"]["guide_low"], 9.0);
    assert!(m["active"].as_u64().unwrap() >= 1);
    let vm = viewer.get("home/month", 200).await;
    assert!(vm["transfusions"].is_number());
    assert!(vm["active"].is_null() && vm["spent_paisa"].is_null());
    // Pledges due: window bounded, empty without monthly pledges.
    c.get("pledges/due?days=63", 400).await;
    c.get("pledges/due?days=-1", 400).await;
    assert!(c
        .get("pledges/due", 200)
        .await
        .as_array()
        .unwrap()
        .is_empty());
    viewer.get("pledges/due", 403).await;
    // Setup checklist: seven steps in order, a child and a Super Admin exist in the fixture.
    let steps = c.get("home/setup", 200).await;
    let names: Vec<_> = steps
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["step"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        names,
        [
            "admin",
            "branding",
            "backup",
            "clinic",
            "staff",
            "medicines",
            "child"
        ]
    );
    assert_eq!(steps[0]["done"], true);
    assert_eq!(steps[3]["done"], true);
    assert_eq!(steps[5]["done"], true);
    assert_eq!(steps[6]["done"], true);
    // Home's queue needs view on transfusions; follow-ups need view on alerts.
    let cashier = only(&c, &[("accounting", "view")]).await;
    cashier.get("home/today", 403).await;
    cashier.get("home/follow-up", 403).await;
    assert!(cashier.get("home/month", 200).await["spent_paisa"].is_number());
}

/// Review loop 2 #11: bookings for the next 7 days are offered to the Who has arrived picker, and a
/// child who walks in early is moved to today and then marked arrived.
#[tokio::test]
async fn early_walk_in_moves_to_today_and_arrives() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let b = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    let id = key(&b).to_string();
    let early = c.get("home/early", 200).await;
    let rows = early.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["transfusion_id"], id.as_str());
    assert_eq!(rows[0]["state"], "early");
    assert_eq!(rows[0]["due_on"], day(3));
    let moved = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(0),"reason":"Came early"}),
            rows[0]["updated_at"].as_str().unwrap(),
            200,
        )
        .await;
    c.send(
        "POST",
        &format!("transfusions/{id}/arrive"),
        json!({}),
        rev(&moved),
        200,
    )
    .await;
    assert!(c
        .get("home/early", 200)
        .await
        .as_array()
        .unwrap()
        .is_empty());
    assert_eq!(
        c.get("home/today", 200).await["rows"][0]["state"],
        "waiting"
    );
}

/// Review loop 2 #2: the donor step waits for the booked day, as the child's arrival does.
#[tokio::test]
async fn donor_arrival_waits_for_the_booked_day() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let b = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(3)}), 201)
        .await;
    let id = key(&b).to_string();
    let d = c.donor(&p, "A+").await;
    assert_eq!(c.reserve(&id, rev(&b), key(&d)).await, 200);
    let held = c.get(&format!("transfusions/{id}"), 200).await;
    c.send(
        "POST",
        &format!("transfusions/{id}/donor-arrived"),
        json!({}),
        rev(&held),
        409,
    )
    .await;
}

/// Review loop 2 #1: Follow up's reschedule (also used by the Call sheet) follows the same rule as
/// the booking form: a child here today stays here when the date moves to today, and the times are
/// cleared once the booking moves to a later day.
#[tokio::test]
async fn follow_up_reschedule_clears_times_only_for_a_later_day() {
    let (c, _dir, p, db) = Client::fixture().await;
    let b = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(0)}), 201)
        .await;
    let id = key(&b).to_string();
    sqlx::query("UPDATE transfusions SET due_on=?1 WHERE id=?2")
        .bind(day(-3))
        .bind(&id)
        .execute(&db)
        .await
        .unwrap();
    let old = c.get(&format!("transfusions/{id}"), 200).await;
    let here = c
        .send(
            "POST",
            &format!("transfusions/{id}/arrive"),
            json!({}),
            rev(&old),
            200,
        )
        .await;
    let today = c
        .send(
            "POST",
            "alerts/reschedule",
            json!({"source":{"kind":"transfusion","id":id},"due_on":day(0),"reason":"Here today"}),
            rev(&here),
            200,
        )
        .await;
    assert!(today["arrived_at"].is_string());
    assert_eq!(
        c.get("home/today", 200).await["rows"][0]["state"],
        "waiting"
    );
    sqlx::query("UPDATE transfusions SET due_on=?1 WHERE id=?2")
        .bind(day(-1))
        .bind(&id)
        .execute(&db)
        .await
        .unwrap();
    let old = c.get(&format!("transfusions/{id}"), 200).await;
    let later = c
        .send(
            "POST",
            "alerts/reschedule",
            json!({"source":{"kind":"transfusion","id":id},"due_on":day(4),"reason":"Went home"}),
            rev(&old),
            200,
        )
        .await;
    assert!(later["arrived_at"].is_null());
    assert_eq!(
        count(
            &db,
            &format!("SELECT count(*) FROM audit_logs WHERE record_id='{id}' AND reason='Arrival times cleared: the booking moved to a later day'")
        )
        .await,
        1
    );
}

/// 0.1.10 loop 3 #2: a booking moved to another day keeps its committed donor (the clinic owner's
/// choice), and the history says which day the donor agreed to, by the booking form and by Follow up.
#[tokio::test]
async fn moved_booking_keeps_its_committed_donor_with_a_note() {
    let (c, _dir, p, db) = Client::fixture().await;
    let g = c.get(&format!("patients/{p}"), 200).await["patient"]["blood_group"]
        .as_str()
        .unwrap()
        .to_string();
    let d = c.donor(&p, &g).await;
    let b = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(1)}), 201)
        .await;
    let id = key(&b).to_string();
    let notes = || {
        format!("SELECT count(*) FROM audit_logs WHERE record_id='{id}' AND reason LIKE 'Donor stayed committed%'")
    };
    // No committed donor: a move writes no such note.
    let b = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(2),"reason":"Moved"}),
            rev(&b),
            200,
        )
        .await;
    assert_eq!(count(&db, &notes()).await, 0);
    assert_eq!(c.reserve(&id, rev(&b), key(&d)).await, 200);
    let old = c.get(&format!("transfusions/{id}"), 200).await;
    let moved = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(0),"reason":"Came early"}),
            rev(&old),
            200,
        )
        .await;
    assert_eq!(moved["arrangement_status"], "donor_committed");
    assert_eq!(moved["assigned_donor_id"], key(&d));
    let note = |on: &str| {
        format!("SELECT count(*) FROM audit_logs WHERE record_id='{id}' AND action='STATUS_CHANGE' AND reason='Donor stayed committed: the commitment was for {on}'")
    };
    let text_day = |n: i64| {
        let d: chrono::NaiveDate = day(n).parse().unwrap();
        d.format("%-d %b %Y").to_string()
    };
    assert_eq!(count(&db, &note(&text_day(2))).await, 1);
    let later = c
        .send(
            "POST",
            "alerts/reschedule",
            json!({"source":{"kind":"transfusion","id":id},"due_on":day(3),"reason":"Rebooked on a call"}),
            rev(&moved),
            200,
        )
        .await;
    assert_eq!(later["arrangement_status"], "donor_committed");
    assert_eq!(count(&db, &note(&text_day(0))).await, 1);
    assert_eq!(count(&db, &notes()).await, 2);
}

/// 0.1.10 Home: the clinic-day times belong to the day they were written. An arrival is refused on a
/// booking for a later day, an undo keeps its reason in the audit, a booking moved to a later day
/// loses its times (by the booking form or Follow up) while one moved to today keeps them, a booking left from an earlier day reads as overdue and can be marked arrived
/// again, and a change of donor clears the donor's arrival.
#[tokio::test]
async fn home_queue_times_belong_to_their_clinic_day() {
    let (c, _dir, p, db) = Client::fixture().await;
    let audited = |reason: &str, id: &str| {
        format!("SELECT count(*) FROM audit_logs WHERE record_id='{id}' AND action='STATUS_CHANGE' AND reason='{reason}'")
    };
    let b = c
        .post("transfusions", json!({"patient_id":p,"due_on":day(2)}), 201)
        .await;
    let id = key(&b).to_string();
    let url = |step: &str| format!("transfusions/{id}/{step}");
    // Not until the booked day.
    c.send("POST", &url("arrive"), json!({}), rev(&b), 409)
        .await;
    let b = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(0),"reason":"Came early"}),
            rev(&b),
            200,
        )
        .await;
    let here = c
        .send("POST", &url("arrive"), json!({}), rev(&b), 200)
        .await;
    // Undo with a reason: audited with it, and the child reads as not here again.
    let gone = c
        .send(
            "POST",
            &url("arrive"),
            json!({"undo":true,"reason":"Wrong child"}),
            rev(&here),
            200,
        )
        .await;
    assert!(gone["arrived_at"].is_null());
    assert_eq!(
        count(&db, &audited("Arrived undone: Wrong child", &id)).await,
        1
    );
    assert_eq!(
        c.get("home/today", 200).await["rows"][0]["state"],
        "not_here"
    );
    let here = c
        .send("POST", &url("arrive"), json!({}), rev(&gone), 200)
        .await;
    // Moved to tomorrow: the times go with the old day.
    let moved = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(1),"reason":"Moved a day"}),
            rev(&here),
            200,
        )
        .await;
    assert!(moved["arrived_at"].is_null());
    assert_eq!(
        count(
            &db,
            &audited(
                "Arrival times cleared: the booking moved to a later day",
                &id
            )
        )
        .await,
        1
    );
    // Booked for yesterday, marked arrived on an earlier day and never finished: overdue today,
    // not counted as booked, and it can be marked arrived again.
    sqlx::query(
        "UPDATE transfusions SET due_on=?1,arrived_at='2020-01-01T05:00:00.000000Z' WHERE id=?2",
    )
    .bind(day(-1))
    .bind(&id)
    .execute(&db)
    .await
    .unwrap();
    let today = c.get("home/today", 200).await;
    assert_eq!(today["rows"][0]["state"], "overdue");
    // Review loop 2 #2: the earlier day's time is not sent as if it were live.
    assert!(today["rows"][0]["arrived_at"].is_null());
    assert_eq!(today["counts"]["overdue"], 1);
    assert_eq!(today["counts"]["booked"], 0);
    let old = c.get(&format!("transfusions/{id}"), 200).await;
    c.send("POST", &url("start"), json!({}), rev(&old), 409)
        .await;
    let again = c
        .send("POST", &url("arrive"), json!({}), rev(&old), 200)
        .await;
    assert_ne!(again["arrived_at"], "2020-01-01T05:00:00.000000Z");
    assert_eq!(
        count(
            &db,
            &audited("Arrived (times from an earlier day cleared)", &id)
        )
        .await,
        1
    );
    assert_eq!(
        c.get("home/today", 200).await["rows"][0]["state"],
        "waiting"
    );
    // Review loop 2 #1: tidying the date to today keeps a child who is here today waiting.
    let again = c
        .send(
            "PATCH",
            &format!("transfusions/{id}"),
            json!({"due_on":day(0),"reason":"Date tidied"}),
            rev(&again),
            200,
        )
        .await;
    assert!(again["arrived_at"].is_string());
    assert_eq!(
        c.get("home/today", 200).await["rows"][0]["state"],
        "waiting"
    );
    // Blood arranged from the same donor keeps the donor's arrival; releasing the donor clears it,
    // so the next donor starts without one.
    let d = c.donor(&p, "A+").await;
    assert_eq!(c.reserve(&id, rev(&again), key(&d)).await, 200);
    let held = c.get(&format!("transfusions/{id}"), 200).await;
    let donor_here = c
        .send("POST", &url("donor-arrived"), json!({}), rev(&held), 200)
        .await;
    let arrangement = format!("demand/{id}/arrangement");
    c.send(
        "POST",
        &arrangement,
        json!({"arrangement_status":"blood_arranged"}),
        rev(&donor_here),
        200,
    )
    .await;
    let kept = c.get(&format!("transfusions/{id}"), 200).await;
    assert!(kept["donor_arrived_at"].is_string());
    c.send(
        "POST",
        &arrangement,
        json!({"arrangement_status":"pending","reason":"Donor could not give"}),
        rev(&kept),
        200,
    )
    .await;
    let released = c.get(&format!("transfusions/{id}"), 200).await;
    assert!(released["donor_arrived_at"].is_null());
    assert_eq!(
        count(
            &db,
            &audited("Donor arrival cleared: the donor changed", &id)
        )
        .await,
        1
    );
    let v = &c.get(&format!("patients/{p}"), 200).await["patient"]["village_id"];
    let other = c
        .post("blood-donors", json!({"name":"Second synthetic donor","village_id":v,"blood_group":"A+","phone":"00000000001","gender":"male","dob":"1991-01-01","status":"eligible"}), 201)
        .await;
    assert_eq!(c.reserve(&id, rev(&released), key(&other)).await, 200);
    let swapped = c.get(&format!("transfusions/{id}"), 200).await;
    assert!(swapped["donor_arrived_at"].is_null());
    assert_eq!(swapped["assigned_donor_id"], other["id"]);
}

/// 0.1.10 Home: chelation is read from the newest issue of each drug, a brand and its generic are
/// one drug, and a newer issue of another chelator is a switch, not a second drug running out.
#[tokio::test]
async fn home_chelation_newest_per_drug_and_switch() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let give = |name: &'static str, on: i64| {
        let c = &c;
        let p = p.clone();
        async move {
            let m = c
                .post(
                    "medicines",
                    json!({"name":name,"strength":"500 mg","unit":"tablet","low_threshold":0}),
                    201,
                )
                .await;
            let b = c.receive(&m, 400, 200, "purchased").await;
            let mut v = issue(&p, &b, 30);
            v["issued_on"] = json!(day(on));
            v["duration_days"] = json!(30);
            c.post("issues", v, 201).await;
        }
    };
    let due = |rows: Value| {
        rows["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["source"]["kind"] == "medicine_due")
            .map(|r| {
                (
                    r["label"].as_str().unwrap().to_string(),
                    r["due_on"].clone(),
                )
            })
            .collect::<Vec<_>>()
    };
    // Deferasirox ran out 10 days ago, then Exjade (the same drug) was issued and runs out in 5.
    give("Deferasirox", -40).await;
    give("Exjade", -25).await;
    assert_eq!(
        due(c.get("home/follow-up", 200).await),
        [("Exjade 500 mg runs out".to_string(), json!(day(5)))]
    );
    // Yesterday the child moved to Kelfer for 30 days: Exjade is no longer running out.
    give("Kelfer", -1).await;
    assert!(due(c.get("home/follow-up", 200).await).is_empty());
}

/// Review loop 2 #7: a child on two chelators together keeps the one running out on Follow up when
/// the other is a drug they already had, and a local deferasirox brand counts as deferasirox.
#[tokio::test]
async fn home_chelation_combination_is_not_a_switch() {
    let (c, _dir, p, _db) = Client::fixture().await;
    let give = |name: &'static str, on: i64, days: i64| {
        let c = &c;
        let p = p.clone();
        async move {
            let m = c
                .post(
                    "medicines",
                    json!({"name":name,"strength":"500 mg","unit":"tablet","low_threshold":0}),
                    201,
                )
                .await;
            let b = c.receive(&m, 400, 200, "purchased").await;
            let mut v = issue(&p, &b, 30);
            v["issued_on"] = json!(day(on));
            v["duration_days"] = json!(days);
            c.post("issues", v, 201).await;
            m
        }
    };
    let kelfer = give("Kelfer", -60, 30).await;
    give("Desirox", -25, 30).await;
    // Kelfer again this week: the child has been on it since before Desirox, so Desirox (running
    // out in 5 days) is still due.
    let b = c.receive(&kelfer, 400, 200, "purchased").await;
    let mut v = issue(&p, &b, 30);
    v["issued_on"] = json!(day(-2));
    v["duration_days"] = json!(60);
    c.post("issues", v, 201).await;
    let rows = c.get("home/follow-up", 200).await;
    let due = rows["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["source"]["kind"] == "medicine_due")
        .map(|r| r["label"].as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    assert_eq!(due, ["Desirox 500 mg runs out"]);
}

/// 0.1.10 Home: a ferritin reading recorded under another test counts as the last ferritin result,
/// and an open order of that test counts as ordered.
#[tokio::test]
async fn home_ferritin_by_reading_under_another_test() {
    let (c, _dir, p, _db) = Client::fixture().await;
    c.send(
        "PUT",
        "clinic-settings",
        json!({"settings":{"ferritin_every_months":"1"},"reason":"Synthetic interval"}),
        "",
        200,
    )
    .await;
    let rows = |v: Value| {
        v["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["source"]["kind"] == "lab_interval")
            .cloned()
            .collect::<Vec<_>>()
    };
    // Registered today: nothing due yet.
    assert!(rows(c.get("home/follow-up", 200).await).is_empty());
    let types = c.get("lab-test-types", 200).await;
    let panel = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| {
            !t["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("ferritin")
        })
        .unwrap()["id"]
        .clone();
    let metric = c
        .post(
            "lab-metrics",
            json!({"test_type_id":panel,"name":"Serum ferritin","unit":"ng/mL"}),
            201,
        )
        .await["id"]
        .clone();
    let media = c.upload("lab_report", "report").await;
    c.post("lab-reports", json!({"patient_id":p,"test_type_id":panel,"test_date":day(-40),"lab_name":"Synthetic lab","media_ids":[media],"values":[{"metric_id":metric,"value":1450}]}), 201).await;
    // 40 days since the reading, with a one-month interval: due, with the reading as the last result.
    let due = rows(c.get("home/follow-up", 200).await);
    assert_eq!(due.len(), 1);
    assert_eq!(due[0]["source"]["id"], p);
    assert_eq!(due[0]["last_result"], 1450.0);
    // An open order of the test that records the reading counts as ordered.
    c.post(
        "lab-orders",
        json!({"patient_id":p,"test_type_id":panel,"due_on":day(3)}),
        201,
    )
    .await;
    assert!(rows(c.get("home/follow-up", 200).await).is_empty());
}

/// 0.1.10 Home: a pledge due says what is owed for every open month by the window's end, and a
/// donor whose pledge dates cannot be read is left out instead of failing the list.
#[tokio::test]
async fn pledges_due_owed_in_all_and_bad_legacy_rows() {
    let (c, _dir, _, db) = Client::fixture().await;
    let d = c.post("financial-donors",json!({"name":"Synthetic pledge","kind":"monthly","pledge_paisa":10000,"pledge_start":"2024-01-31","pledge_end":"2024-04-30"}),201).await;
    let cash = &c.get("payment-accounts", 200).await[0];
    c.post("donations", json!({"donor_id":key(&d),"amount_paisa":12000,"fund":"general","method":"cash","received_on":"2024-02-29","account_id":key(cash)}), 201).await;
    let legacy = c.post("financial-donors",json!({"name":"Synthetic legacy pledge","kind":"monthly","pledge_paisa":5000,"pledge_start":"2024-01-31"}),201).await;
    sqlx::query("UPDATE financial_donors SET pledge_start='31/01/2024' WHERE id=?")
        .bind(key(&legacy))
        .execute(&db)
        .await
        .unwrap();
    let due = c.get("pledges/due?days=0", 200).await;
    let rows = due.as_array().unwrap();
    assert_eq!(rows.len(), 1, "the unreadable legacy pledge is left out");
    // January is paid and February part paid; February, March and April are open.
    assert_eq!(rows[0]["donor_id"], d["id"]);
    assert_eq!(rows[0]["due_on"], "2024-02-29");
    assert_eq!(rows[0]["amount_paisa"], 8000);
    assert_eq!(rows[0]["owed_paisa"], 28000);
    assert_eq!(rows[0]["months"], 3);
}

/// GET /patients/matches (0.1.10, Register child): the same child and father's name, the same
/// father's CNIC or the same phone (last ten digits) is a possible match; a name alone is not.
/// Needs registration edit; unknown parameters and over-long values are refused.
#[tokio::test]
async fn patient_matches_before_registration() {
    let (c, _dir, patient, _db) = Client::fixture().await;
    let hits = |v: Value| v.as_array().unwrap().clone();
    let one = hits(
        c.get(
            "patients/matches?full_name=%20demo%20%20CHILD&father_name=demo%20father",
            200,
        )
        .await,
    );
    assert_eq!(one.len(), 1);
    assert_eq!(one[0]["id"], json!(patient));
    assert_eq!(one[0]["reason"], "name_and_father");
    assert!(one[0]["reg_no"].as_str().unwrap().starts_with("REG-"));
    assert_eq!(one[0]["father_name"], "Demo Father");
    // Phones and CNICs never travel back in the match.
    assert!(one[0].get("phone").is_none() && one[0].get("father_cnic").is_none());
    let none = c
        .get(
            "patients/matches?full_name=Demo%20Child&father_name=Someone%20Else",
            200,
        )
        .await;
    assert!(hits(none).is_empty(), "a name alone is not a match");
    let cnic = hits(
        c.get("patients/matches?father_cnic=00000-0000000-0", 200)
            .await,
    );
    assert_eq!(cnic[0]["reason"], "cnic");
    let phone = hits(
        c.get("patients/matches?phone=%2B92%20300%200000000", 200)
            .await,
    );
    assert_eq!(phone.len(), 1);
    assert_eq!(phone[0]["reason"], "phone");
    assert!(hits(c.get("patients/matches?phone=0000000", 200).await).is_empty());
    assert!(hits(c.get("patients/matches", 200).await).is_empty());
    // The strongest reason wins when several hold.
    let all = hits(
        c.get(
            "patients/matches?full_name=Demo%20Child&father_name=Demo%20Father&phone=03000000000",
            200,
        )
        .await,
    );
    assert_eq!(
        (all.len(), all[0]["reason"].as_str()),
        (1, Some("name_and_father"))
    );
    assert_eq!(
        c.refused("GET", "patients/matches?village=V", Value::Null, "", 400)
            .await,
        "INVALID_INPUT"
    );
    let long = "a".repeat(101);
    assert_eq!(
        c.refused(
            "GET",
            &format!("patients/matches?full_name={long}"),
            Value::Null,
            "",
            400
        )
        .await,
        "INVALID_INPUT"
    );
    let viewer = c.restricted(&[("registration", "view")]).await;
    assert_eq!(
        viewer
            .refused(
                "GET",
                "patients/matches?phone=03000000000",
                Value::Null,
                "",
                403
            )
            .await,
        "FORBIDDEN"
    );
    // An archived child is not offered.
    c.send(
        "DELETE",
        &format!("patients/{patient}"),
        json!({"reason":"Synthetic archive"}),
        c.get(&format!("patients/{patient}"), 200).await["patient"]["updated_at"]
            .as_str()
            .unwrap(),
        200,
    )
    .await;
    assert!(hits(c.get("patients/matches?phone=03000000000", 200).await).is_empty());
}

#[tokio::test]
async fn centre_branding_requires_admin_and_updates_prints_atomically() {
    let (c, _dir, p, db) = Client::fixture().await;
    let before = c.get("branding", 200).await;
    let input = json!({"organization":"Synthetic Centre","logo_png":null,"remove_logo":false,"reason":"Fixture"});
    let manager = c.restricted(&[]).await;
    manager
        .send("PUT", "branding", input.clone(), "initial", 403)
        .await;
    manager
        .post(
            "restores/verify",
            json!({"selection_token":"test","recovery_key":"test","import_review":true}),
            403,
        )
        .await;
    for bad in [
        json!({"organization":" "}),
        json!({"reason":""}),
        json!({"organization":"x".repeat(161)}),
        json!({"logo_png":"iVBORw0KGgo="}),
    ] {
        let mut v = input.clone();
        v.as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        c.send("PUT", "branding", v, "initial", 400).await;
    }
    assert_eq!(c.get("branding", 200).await, before);
    let saved = c
        .send("PUT", "branding", input.clone(), "initial", 200)
        .await;
    assert_eq!(saved["organization"], "Synthetic Centre");
    assert_eq!(
        c.get(&format!("patients/{p}/print"), 200).await["branding"],
        "Synthetic Centre"
    );
    c.send("PUT", "branding", input, "initial", 412).await;
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM audit_logs WHERE record_id IN (SELECT id FROM clinic_branding)"
        )
        .await,
        1
    );
    db::close(db).await;
}

#[tokio::test]
async fn patient_matches_rank_before_limit() {
    let (c, _dir, patient, db) = Client::fixture().await;
    let hits = |v: Value| v.as_array().unwrap().clone();
    sqlx::query("UPDATE families SET father_name='Demo   Father'")
        .execute(&db)
        .await
        .unwrap();
    for i in 0..21 {
        sqlx::query("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis) SELECT ?,created_at,updated_at,created_by,?,family_id,?,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis FROM patients WHERE id=?")
            .bind(uuid::Uuid::new_v4().to_string()).bind(format!("A{i:03}")).bind(format!("Synthetic {i}")).bind(&patient).execute(&db).await.unwrap();
    }
    let crowded = hits(
        c.get(
            "patients/matches?full_name=Demo%20Child&father_name=Demo%20Father&phone=03000000000",
            200,
        )
        .await,
    );
    assert_eq!(crowded.len(), 20);
    assert_eq!(crowded[0]["id"], patient);
    assert_eq!(crowded[0]["reason"], "name_and_father");
}
