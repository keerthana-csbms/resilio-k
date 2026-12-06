"""Predictive Flash-Flood AI Engine powered by scikit-learn and NumPy."""

import logging
from typing import Any, Dict, List

import numpy as np
from sklearn.ensemble import GradientBoostingRegressor, RandomForestClassifier

logger = logging.getLogger("resilio.weather_ai")

ZONE_COLOR_LABELS: List[str] = ["GREEN", "YELLOW", "ORANGE", "RED"]
FEATURE_NAMES: List[str] = [
    "rainfall_mmh",
    "rainfall_3h_cum_mm",
    "pressure_drop_hpa",
    "humidity_pct",
    "wind_gust_kmh",
    "elevation_risk_factor",
]


class FlashFloodPredictor:
    """
    Scikit-learn ensemble predictor combining:
      1. RandomForestClassifier -> predicts zone_color ('GREEN'|'YELLOW'|'ORANGE'|'RED')
         and calibrated class probabilities for flood_probability.
      2. GradientBoostingRegressor -> predicts next-horizon rainfall intensity (mm/h).
    """

    def __init__(self) -> None:
        self._classifier: RandomForestClassifier | None = None
        self._regressor: GradientBoostingRegressor | None = None
        self._is_trained: bool = False

    def train(self, n_samples: int = 800, seed: int = 42) -> None:
        """Trains the flash-flood classifier and rainfall regressor on synthetic hydrological telemetry."""
        rng = np.random.default_rng(seed)

        # Generate synthetic meteorological & basin topography observations
        rainfall_mmh = rng.uniform(0.0, 145.0, n_samples)
        rainfall_3h_cum_mm = np.clip(
            rainfall_mmh * rng.uniform(1.4, 2.8, n_samples) + rng.normal(0.0, 8.0, n_samples),
            0.0,
            400.0,
        )
        pressure_drop_hpa = np.clip(
            (rainfall_mmh / 18.0) + rng.normal(1.5, 1.8, n_samples),
            0.0,
            25.0,
        )
        humidity_pct = np.clip(
            58.0 + (rainfall_mmh * 0.30) + rng.normal(0.0, 7.0, n_samples),
            35.0,
            100.0,
        )
        wind_gust_kmh = np.clip(
            12.0 + (rainfall_mmh * 0.48) + rng.normal(0.0, 9.0, n_samples),
            5.0,
            115.0,
        )
        elevation_risk_factor = rng.uniform(0.10, 1.00, n_samples)

        X = np.column_stack([
            rainfall_mmh,
            rainfall_3h_cum_mm,
            pressure_drop_hpa,
            humidity_pct,
            wind_gust_kmh,
            elevation_risk_factor,
        ])

        # Hydrological runoff & flash-flood severity index
        flood_index = (
            (rainfall_mmh * 0.55)
            + (rainfall_3h_cum_mm * 0.16)
            + (pressure_drop_hpa * 1.9)
            + (np.maximum(0.0, humidity_pct - 65.0) * 0.25)
            + (wind_gust_kmh * 0.12)
            + (elevation_risk_factor * 28.0)
        )

        # Target classes: 0=GREEN, 1=YELLOW, 2=ORANGE, 3=RED
        y_class = np.zeros(n_samples, dtype=int)
        y_class[flood_index >= 48.0] = 1
        y_class[flood_index >= 82.0] = 2
        y_class[flood_index >= 118.0] = 3

        # Target future rainfall over the next prediction window
        y_pred_rain = np.clip(
            rainfall_mmh * (1.02 + 0.015 * pressure_drop_hpa)
            + 0.05 * rainfall_3h_cum_mm
            + rng.normal(0.0, 4.0, n_samples),
            0.0,
            185.0,
        )

        self._classifier = RandomForestClassifier(
            n_estimators=100,
            max_depth=8,
            random_state=seed,
        )
        self._classifier.fit(X, y_class)

        self._regressor = GradientBoostingRegressor(
            n_estimators=80,
            max_depth=4,
            learning_rate=0.08,
            random_state=seed,
        )
        self._regressor.fit(X, y_pred_rain)

        self._is_trained = True
        logger.info("FlashFloodPredictor trained on %d hydrological samples.", n_samples)

    def ensure_trained(self) -> None:
        if not self._is_trained or self._classifier is None or self._regressor is None:
            self.train()

    def predict(self, features: Dict[str, float]) -> Dict[str, Any]:
        """Predicts flash-flood severity color, probability, rainfall rate, and horizon."""
        self.ensure_trained()
        assert self._classifier is not None and self._regressor is not None

        vector = np.array([[
            float(features.get("rainfall_mmh", 0.0)),
            float(features.get("rainfall_3h_cum_mm", 0.0)),
            float(features.get("pressure_drop_hpa", 0.0)),
            float(features.get("humidity_pct", 70.0)),
            float(features.get("wind_gust_kmh", 15.0)),
            float(features.get("elevation_risk_factor", 0.5)),
        ]])

        class_idx = int(self._classifier.predict(vector)[0])
        probs = self._classifier.predict_proba(vector)[0]

        # Align probabilities to all 4 classes safely
        class_prob_map = {
            ZONE_COLOR_LABELS[int(cls)]: float(prob)
            for cls, prob in zip(self._classifier.classes_, probs)
        }
        zone_color = ZONE_COLOR_LABELS[class_idx]

        # Calibrated scalar flood probability [0.0, 1.0]
        flood_probability = (
            0.06 * class_prob_map.get("GREEN", 0.0)
            + 0.42 * class_prob_map.get("YELLOW", 0.0)
            + 0.76 * class_prob_map.get("ORANGE", 0.0)
            + 0.96 * class_prob_map.get("RED", 0.0)
        )
        flood_probability = round(float(np.clip(flood_probability, 0.0, 1.0)), 3)

        predicted_rainfall = round(
            float(np.clip(self._regressor.predict(vector)[0], 0.0, 220.0)),
            1,
        )

        horizon_map = {
            "RED": 45,
            "ORANGE": 60,
            "YELLOW": 90,
            "GREEN": 180,
        }

        return {
            "zone_color": zone_color,
            "flood_probability": flood_probability,
            "predicted_rainfall_mmh": predicted_rainfall,
            "prediction_horizon_mins": horizon_map[zone_color],
        }


# Singleton predictor instance initialized for immediate use
flood_predictor = FlashFloodPredictor()
flood_predictor.train()


def predict_zone_risk(features: Dict[str, float]) -> Dict[str, Any]:
    """
    Public prediction helper returning:
      {
        "zone_color": "GREEN" | "YELLOW" | "ORANGE" | "RED",
        "flood_probability": float,
        "predicted_rainfall_mmh": float,
        "prediction_horizon_mins": int,
      }
    """
    return flood_predictor.predict(features)
