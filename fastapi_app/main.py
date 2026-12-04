"""Read-only FastAPI inference service for the existing PayGuard URL model."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

LOGGER = logging.getLogger("payguard.inference")
ARTIFACT_DIR = Path(os.getenv("PAYGUARD_MODEL_DIR", Path(__file__).resolve().parents[1] / "payguard_artifacts"))
METADATA_PATH = ARTIFACT_DIR / "model_metadata.json"
CLASSIFIER_PATH = ARTIFACT_DIR / "url_classifier_model.joblib"
SCALER_PATH = ARTIFACT_DIR / "url_scaler.joblib"
VECTORIZER_PATH = ARTIFACT_DIR / "url_tfidf_vectorizer.joblib"

FEATURE_COLUMNS = (
    "url_len",
    "domain_len",
    "dot_count",
    "hyphen_count",
    "at_count",
    "digit_count",
    "has_ip",
)
MAX_URL_LENGTH = 4096


class PredictionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(min_length=1, max_length=MAX_URL_LENGTH)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("url must not be empty")
        parsed = urlparse(value if "://" in value else f"https://{value}")
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("url must contain a valid HTTP(S) hostname")
        return value


class PredictionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prediction: int
    label: str
    probability: float = Field(ge=0, le=1)


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
    model_name: str | None = None


def _numeric_features(url: str) -> list[list[float]]:
    parsed = urlparse(url if "://" in url else f"https://{url}")
    domain = parsed.hostname or ""
    return [[
        float(len(url)),
        float(len(domain)),
        float(url.count(".")),
        float(url.count("-")),
        float(url.count("@")),
        float(sum(character.isdigit() for character in url)),
        float(all(part.isdigit() and 0 <= int(part) <= 255 for part in domain.split(".")) if domain else False),
    ]]


def _load_artifacts() -> dict[str, Any]:
    import joblib

    required = (METADATA_PATH, CLASSIFIER_PATH, SCALER_PATH, VECTORIZER_PATH)
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise FileNotFoundError("Missing model artifacts: " + ", ".join(missing))

    metadata = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
    if tuple(metadata.get("feature_cols", ())) != FEATURE_COLUMNS:
        raise ValueError("Model metadata feature order does not match the inference contract")

    return {
        "metadata": metadata,
        "classifier": joblib.load(CLASSIFIER_PATH),
        "scaler": joblib.load(SCALER_PATH),
        "vectorizer": joblib.load(VECTORIZER_PATH),
    }


def _create_app() -> FastAPI:
    app = FastAPI(title="PayGuard URL Model Inference", version="1.0.0")
    app.state.artifacts = None
    app.state.load_error = None
    try:
        app.state.artifacts = _load_artifacts()
    except Exception as error:  # startup remains inspectable and health reports failure
        app.state.load_error = str(error)
        LOGGER.exception("PayGuard model artifacts could not be loaded")

    @app.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        artifacts = app.state.artifacts
        return HealthResponse(
            status="ok" if artifacts else "degraded",
            model_loaded=artifacts is not None,
            model_name=artifacts["metadata"].get("model_name") if artifacts else None,
        )

    @app.post("/predict", response_model=PredictionResponse)
    async def predict(payload: PredictionRequest, request: Request) -> PredictionResponse:
        artifacts = request.app.state.artifacts
        if artifacts is None:
            raise HTTPException(status_code=503, detail="Model is unavailable")
        try:
            numeric = artifacts["scaler"].transform(_numeric_features(payload.url))
            text = artifacts["vectorizer"].transform([payload.url])
            from scipy.sparse import hstack

            features = hstack([text, numeric], format="csr")
            classifier = artifacts["classifier"]
            prediction = int(classifier.predict(features)[0])
            probabilities = classifier.predict_proba(features)[0]
            probability = float(probabilities[prediction])
            label_mapping = artifacts["metadata"]["label_mapping"]
            label = next(
                (str(name) for name, value in label_mapping.items() if int(value) == prediction),
                str(prediction),
            )
            return PredictionResponse(prediction=prediction, label=label, probability=probability)
        except Exception as error:
            LOGGER.exception("Model inference failed")
            raise HTTPException(status_code=500, detail="Model inference failed") from error

    return app


app = _create_app()
