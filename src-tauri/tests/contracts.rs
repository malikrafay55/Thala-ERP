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
    async fn post(&self, path: &str, data: Value, status: u16) -> Value {
        self.send("POST", path, data, "", status).await
    }
    async fn get(&self, path: &str, status: u16) -> Value {
        self.send("GET", path, Value::Null, "", status).await
    }
}
#[tokio::test]
async fn setup_login_grants_revocation_and_location_integrity() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let state = App::new(db.clone(), LocalFsStorage(dir.path().to_owned()));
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
        403,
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
        LocalFsStorage(dir.path().into()),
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
    let fs = LocalFsStorage(dir.path().into());
    let owner = uuid::Uuid::new_v4();
    assert!(fs.stage(owner, "image/jpeg", b"bad").is_err());
    let obj = fs.stage(owner, "application/pdf", b"%PDF-test").unwrap();
    assert!(fs.commit(uuid::Uuid::new_v4(), &obj).is_err());
    fs.commit(owner, &obj).unwrap();
    assert!(fs.open(uuid::Uuid::new_v4(), &obj).is_err());
    assert_eq!(fs.open(owner, &obj).unwrap(), b"%PDF-test");
}
#[tokio::test]
async fn intake_duplicate_rollback_siblings_and_support() {
    let dir = tempfile::tempdir().unwrap();
    let db = db::memory().await.unwrap();
    let s = App::new(db.clone(), LocalFsStorage(dir.path().into()));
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
    let first = c.post("patients", body.clone(), 201).await;
    body["patient"]["full_name"] = json!("  DEMO   child ");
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
        family,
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
        json!({"lifecycle_status":"deceased","status_date":"2010-01-01"}),
        rev,
        400,
    )
    .await;
    let changed = c
        .send(
            "POST",
            &format!("{url}/lifecycle"),
            json!({"lifecycle_status":"transferred","status_date":"2025-02-01"}),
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
        let s = App::new(db.clone(), LocalFsStorage(dir.path().into()));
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
async fn clinical_supersession() {
    let (c, _dir, p, db) = Client::fixture().await;
    for day in ["2024-02-09", "2024-02-10", "2024-02-11"] {
        if day == "2024-02-10" {
            c.post("transfusions", json!({"patient_id":p,"due_on":day}), 201)
                .await;
        }
        c.post("consultations", json!({"patient_id":p,"scheduled_on":day,"status":"scheduled","doctor":"Demo","facility":"Centre","purpose":"Test"}), 201).await;
    }
    c.post("transfusions",json!({"patient_id":p,"performed_on":"2024-02-10","facility":"Demo","transfused_group":"A+","pre_hb":8,"quantity":1,"unit":"units","reaction":"none","next_due_on":"2024-02-11"}),201).await;
    c.post("consultations",json!({"patient_id":p,"scheduled_on":"2024-02-10","completed_on":"2024-02-10","status":"completed","doctor":"Demo","facility":"Centre","purpose":"Test"}),201).await;
    for path in ["transfusions", "consultations"] {
        assert_eq!(c.get(path, 200).await.as_array().unwrap().len(), 2);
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
    let (c, _dir, _, db) = Client::fixture().await;
    sqlx::raw_sql(include_str!("../migrations/008_lab_defaults.sql"))
        .execute(&db)
        .await
        .unwrap();
    let rows = c.get("lab-metrics?limit=100", 200).await;
    let metrics = rows.as_array().unwrap();
    assert_eq!(metrics.len(), 22);
    let hb = metrics.iter().find(|m| m["name"] == "Hb").unwrap();
    assert_eq!(hb["unit"], "g/dL");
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
    let metric_path = format!("lab-metrics/{}",key(&m));
    let new_metric = c.send("PATCH", &metric_path, json!({"unit":"updated","reason":"Version test"}),rev(&m),200).await;
    assert_ne!(m["id"], new_metric["id"]);
    c.get(&metric_path,404).await;
    let original = c.get(&format!("{url}{},{}",ids[0],ids[1]),200).await;
    assert_eq!(original[0]["unit"],"demo");
    assert_eq!(original[0]["flag"],"high");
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
fn payment(p: &str, account: &str) -> Value {
    json!({"patient_id":p,"paid_on":"2024-02-29","kind":"stipend","fund":"zakat","amount_paisa":12345,"method":"cash","account_id":account,"recipient":"Demo recipient"})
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
        c.post(
            "blood-donations",
            json!({"donor_id":key(&d),"donated_on":day(n)}),
            201,
        )
        .await;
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
        json!({"lifecycle_status":"transferred","status_date":day(0)}),
        rev(&old["patient"]),
        200,
    )
    .await;
    assert_eq!(c.get("demand", 200).await[0]["active"], 0);
    assert_eq!(c.get("alerts", 200).await.as_array().unwrap().len(), 2);
    assert_eq!(c.get("alerts/summary", 200).await["total_count"], 2);
    assert_eq!(limited.get("alerts/summary", 200).await["total_count"], 0);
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
    assert_eq!(
        c.get("pledges/overdue?month=2024-02", 200).await[0]["due_paisa"],
        10000
    );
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
        c.get("reports/income-expense?month=2024-02", 200).await["totals"]["Income"],
        120.0
    );
    let path = format!("vouchers/{}/void", key(v));
    let limited = c.restricted(&[("hr", "none"), ("donations", "none")]).await;
    limited.get("donations", 403).await;
    limited.get("staff", 403).await;
    assert!(limited.get("dashboard", 200).await["finance"].is_null());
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
    assert!(text["text"].as_str().unwrap().contains("VOID"));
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
    assert_eq!(c.get(path, 200).await["totals"]["Expense"], 126.9);
    c.send(
        "POST",
        &format!("vouchers/{}/void", key(linked)),
        json!({"reason":"duplicate"}),
        rev(linked),
        200,
    )
    .await;
    assert_eq!(c.get(path, 200).await["totals"]["Expense"], 3.45);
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
        .await["sections"][0]["totals"]["Net pay"],
        996.0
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
    assert_eq!(ledger["totals"]["Net"], 1899.95);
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
        c.get(&format!("reports/ledger?{base}"), 200).await["totals"]["Net"],
        1900.95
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
    backup::journal_move(dir.path().join(&actor), root.join("media").join(&actor)).unwrap();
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
    backup::journal_move(dep, &saved).unwrap();
    assert!(archive::stage(path.clone(), ctx.recovery, &ctx)
        .await
        .is_err());
    backup::journal_move(saved, dep).unwrap();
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
    backup::journal_move(copy.path().join("clinic.db"), &dbpath).unwrap();
    backup::journal_move(copy.path().join("media"), ctx.root.join("media")).unwrap();
    let db = db::open(&dbpath, &ctx.db_key).await.unwrap();
    let mut app = App::new(db.clone(), LocalFsStorage(ctx.root.join("media")));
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
    db.close().await;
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
    db.close().await;
    let journal = ctx.root.join("restore-journal");
    fs::create_dir(&journal).unwrap();
    backup::journal_move(&dbpath, journal.join("clinic.db")).unwrap();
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
