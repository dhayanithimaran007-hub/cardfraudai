"""Input validation helpers for single, batch, and CSV feature payloads."""

import csv
import io
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd

ALLOWED_CSV_CONTENT_TYPES = {
    "",
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "text/plain",
    "application/octet-stream",
}


class InputValidationError(ValueError):
    """Raised when user-supplied features or CSV files fail strict schema validation."""


def sanitize_filename(filename: str | None) -> str:
    """Return a safe basename for display and Content-Disposition headers."""
    if not filename:
        return "uploaded.csv"
    base = Path(filename).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base).strip("._")
    if not cleaned:
        return "uploaded.csv"
    if not cleaned.lower().endswith(".csv"):
        cleaned = f"{cleaned}.csv"
    return cleaned[:120]


def validate_feature_columns_match(
    provided_columns: list[str] | set[str],
    expected_columns: list[str],
    *,
    context: str = "input",
) -> None:
    """Ensure provided feature names match expected_columns with no missing or extra columns."""
    expected_set = set(expected_columns)
    provided_set = set(provided_columns)

    missing = [col for col in expected_columns if col not in provided_set]
    unexpected = sorted(provided_set - expected_set)

    problems: list[str] = []
    if missing:
        preview = ", ".join(missing[:8])
        suffix = f" (+{len(missing) - 8} more)" if len(missing) > 8 else ""
        problems.append(f"missing required columns: [{preview}{suffix}]")
    if unexpected:
        preview = ", ".join(unexpected[:8])
        suffix = f" (+{len(unexpected) - 8} more)" if len(unexpected) > 8 else ""
        problems.append(f"unexpected columns: [{preview}{suffix}]")

    if problems:
        raise InputValidationError(
            f"Invalid {context} feature schema ({len(expected_columns)} features expected): "
            + "; ".join(problems)
        )


def validate_single_features(
    raw_features: dict[str, float],
    expected_columns: list[str],
) -> pd.DataFrame:
    """Validate and order a single transaction feature mapping into a 1-row DataFrame."""
    validate_feature_columns_match(
        list(raw_features.keys()), expected_columns, context="transaction"
    )

    ordered_row: dict[str, list[float]] = {}
    for col in expected_columns:
        val = raw_features[col]
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise InputValidationError(f"Feature '{col}' must be numeric.")
        fval = float(val)
        if not math.isfinite(fval):
            raise InputValidationError(f"Feature '{col}' must be finite.")
        ordered_row[col] = [fval]

    return pd.DataFrame(ordered_row, columns=expected_columns, dtype="float64")


def validate_batch_transactions(
    transactions: list[dict[str, float]],
    expected_columns: list[str],
    max_rows: int,
) -> pd.DataFrame:
    """Validate and order a batch of transaction mappings into an ordered DataFrame."""
    if not transactions:
        raise InputValidationError("Transaction batch must not be empty.")
    if len(transactions) > max_rows:
        raise InputValidationError(
            f"Batch size {len(transactions)} exceeds maximum allowed limit of {max_rows} rows."
        )

    ordered_rows: list[list[float]] = []
    for idx, row in enumerate(transactions, start=1):
        validate_feature_columns_match(
            list(row.keys()), expected_columns, context=f"row {idx}"
        )
        ordered_values: list[float] = []
        for col in expected_columns:
            val = row[col]
            if isinstance(val, bool) or not isinstance(val, (int, float)):
                raise InputValidationError(
                    f"Row {idx} feature '{col}' must be numeric."
                )
            fval = float(val)
            if not math.isfinite(fval):
                raise InputValidationError(
                    f"Row {idx} feature '{col}' must be finite."
                )
            ordered_values.append(fval)
        ordered_rows.append(ordered_values)

    return pd.DataFrame(ordered_rows, columns=expected_columns, dtype="float64")


def validate_csv_upload_metadata(filename: str | None, content_type: str | None) -> str:
    """Validate uploaded file extension and MIME type before reading/parsing."""
    if not filename or not filename.strip():
        raise InputValidationError("Uploaded file must include a valid .csv filename.")

    if not filename.lower().strip().endswith(".csv"):
        raise InputValidationError(
            "Invalid file format. Only .csv files are accepted."
        )

    normalized_ct = (content_type or "").split(";")[0].strip().lower()
    if normalized_ct not in ALLOWED_CSV_CONTENT_TYPES:
        raise InputValidationError(
            f"Unsupported content type '{normalized_ct}'. Please upload a valid CSV file."
        )

    return sanitize_filename(filename)


def validate_and_parse_csv(
    content: bytes,
    expected_columns: list[str],
    max_rows: int,
) -> pd.DataFrame:
    """Parse raw CSV bytes, validate exact columns and finite numeric values, and reorder."""
    if not content or not content.strip():
        raise InputValidationError("Uploaded CSV file is empty.")

    try:
        decoded = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise InputValidationError(
            "CSV file must be valid UTF-8 encoded text."
        ) from exc

    # Inspect raw header row explicitly so duplicate column headers give a crisp error.
    first_line_reader = csv.reader(io.StringIO(decoded))
    try:
        header = next(first_line_reader)
    except StopIteration as exc:
        raise InputValidationError("Uploaded CSV file contains no header row.") from exc

    cleaned_header = [col.strip() for col in header]
    if len(set(cleaned_header)) != len(cleaned_header):
        seen: set[str] = set()
        duplicates: list[str] = []
        for col in cleaned_header:
            if col in seen and col not in duplicates:
                duplicates.append(col)
            seen.add(col)
        raise InputValidationError(
            f"CSV contains duplicate column headers: {duplicates}"
        )

    validate_feature_columns_match(cleaned_header, expected_columns, context="CSV")

    try:
        df = pd.read_csv(
            io.StringIO(decoded),
            skipinitialspace=True,
            na_values=["", "NA", "N/A", "null", "NULL", "NaN", "nan", "None"],
            keep_default_na=True,
        )
    except Exception as exc:
        raise InputValidationError(f"Unable to parse CSV file: {exc}") from exc

    df.columns = [str(col).strip() for col in df.columns]

    if df.empty:
        raise InputValidationError(
            "Uploaded CSV file contains a header row but no transaction rows."
        )

    if len(df) > max_rows:
        raise InputValidationError(
            f"CSV contains {len(df)} rows, exceeding the maximum allowed {max_rows} rows."
        )

    # Reorder strictly to match feature_columns.json
    df = df[expected_columns].copy()

    for col in expected_columns:
        series = df[col]
        if pd.api.types.is_bool_dtype(series):
            raise InputValidationError(
                f"CSV column '{col}' contains boolean values; numeric values are required."
            )
        if series.dtype == object:
            # Reject explicit string booleans if parsed as object
            lowered = series.dropna().astype(str).str.strip().str.lower()
            if lowered.isin({"true", "false"}).any():
                raise InputValidationError(
                    f"CSV column '{col}' contains boolean text values; numeric values are required."
                )
        try:
            numeric_series = pd.to_numeric(series, errors="raise")
        except (ValueError, TypeError) as exc:
            raise InputValidationError(
                f"CSV column '{col}' contains non-numeric values."
            ) from exc

        if numeric_series.isna().any():
            missing_count = int(numeric_series.isna().sum())
            raise InputValidationError(
                f"CSV column '{col}' contains {missing_count} missing or NaN value(s)."
            )

        values = numeric_series.to_numpy(dtype=np.float64)
        if not np.isfinite(values).all():
            raise InputValidationError(
                f"CSV column '{col}' contains infinite (+/-Inf) values."
            )
        df[col] = values

    return df
