use super::{models::*, service};
use crate::{
    core::{auth, error::*, http::*},
    App,
};
use axum::response::IntoResponse;
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Response,
    routing::get,
    Json, Router,
};
async fn accounts(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<LedgerAccount>>>> {
    let (mut tx, a) = auth::access(&s, &h, "accounting", false).await?;

    let rows = service::accounts(&mut tx, &a, None).await?;
    q.select(rows, "accounts", |x| (&x.id, &x.created_at, &x.name))
}
async fn one_accounts(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "accounting", false).await?;
    let r = service::one_accounts(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_accounts(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LedgerAccountInput>,
) -> Result<Response> {
    let r = service::create_accounts(&s, &h, v).await?;
    record(
        &r,
        &r.updated_at,
        Some(format!("/api/v1/accounts/{}", r.id)),
    )
}
async fn edit_accounts(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_accounts(&s, &h, &key, v, false).await?;
    record(&r, &r.updated_at, None)
}
async fn retire_accounts(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_accounts(&s, &h, &key, v, true).await?;
    record(&r, &r.updated_at, None)
}
async fn expense_categories(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<ExpenseCategory>>>> {
    let (mut tx, a) = auth::access(&s, &h, "accounting", false).await?;

    let rows = service::expense_categories(&mut tx, &a, None).await?;
    q.select(rows, "expense-categories", |x| {
        (&x.id, &x.created_at, &x.name)
    })
}
async fn one_expense_categories(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "accounting", false).await?;
    let r = service::one_expense_categories(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_expense_categories(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<ExpenseCategoryInput>,
) -> Result<Response> {
    let r = service::create_expense_categories(&s, &h, v).await?;
    record(
        &r,
        &r.updated_at,
        Some(format!("/api/v1/expense-categories/{}", r.id)),
    )
}
async fn edit_expense_categories(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_expense_categories(&s, &h, &key, v, false).await?;
    record(&r, &r.updated_at, None)
}
async fn retire_expense_categories(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_expense_categories(&s, &h, &key, v, true).await?;
    record(&r, &r.updated_at, None)
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/accounting/transfers", axum::routing::post(transfer))
        .route("/vouchers", axum::routing::get(vouchers))
        .route("/vouchers/{id}", axum::routing::get(voucher))
        .route("/vouchers", axum::routing::post(add_voucher))
        .route("/vouchers/{id}/void", axum::routing::post(void_voucher))
        .route("/balances", axum::routing::get(balances))
        .route("/payment-accounts", get(payment_accounts))
        .route("/accounts", get(accounts).post(create_accounts))
        .route("/accounts/{id}", get(one_accounts).patch(edit_accounts))
        .route(
            "/accounts/{id}/retire",
            axum::routing::post(retire_accounts),
        )
        .route(
            "/expense-categories",
            get(expense_categories).post(create_expense_categories),
        )
        .route(
            "/expense-categories/{id}",
            get(one_expense_categories).patch(edit_expense_categories),
        )
        .route(
            "/expense-categories/{id}/retire",
            axum::routing::post(retire_expense_categories),
        )
}
async fn payment_accounts(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<Vec<PaymentAccount>>>> {
    Ok(ok(service::payment_accounts(&s, &h).await?))
}
async fn vouchers(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<Voucher>>> = service::vouchers(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn voucher(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: Voucher = service::voucher(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn add_voucher(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<VoucherInput>,
) -> Result<axum::response::Response> {
    let row: Voucher = service::add_voucher(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/vouchers/{}", row.id)),
    )
}
async fn void_voucher(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<VoidInput>,
) -> Result<axum::response::Response> {
    let row: VoucherVoid = service::void_voucher(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn balances(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<Balance> = service::balances(&s, &h, v).await?;
    Ok(ok(row).into_response())
}

async fn transfer(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<TransferInput>,
) -> Result<axum::response::Response> {
    let row = service::transfer(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/vouchers/{}", row.id)),
    )
}
