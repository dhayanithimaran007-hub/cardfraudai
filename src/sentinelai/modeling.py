import os
if __package__:
    from .gpu_logistic import CudaLogisticRegression
else:
    from gpu_logistic import CudaLogisticRegression

import pandas as pd


x_train=pd.read_csv("data/processed/X_train.csv")
x_test=pd.read_csv("data/processed/X_test.csv")
y_train=pd.read_csv("data/processed/Y_train.csv").squeeze()
y_test=pd.read_csv("data/processed/Y_test.csv").squeeze()

model=CudaLogisticRegression(max_iter=1000)
model.fit(x_train,y_train)

print("Baseline model training Completed")

y_pred=model.predict(x_test)

print("\n Predictions generated Successfully")
print("Total Predictions:",len(y_pred))
print("Legitimate predictions: ",(y_pred==0).sum())
print("Fraud Predictions: ",(y_pred==1).sum())

from sklearn.metrics import confusion_matrix

cm=confusion_matrix(y_test,y_pred)

print("\nConfusion Matrix")

print(cm)

tn,fp,fn,tp=cm.ravel()

print("True negative:",tn)
print("False positive:",fp)
print("False negative:",fn)
print("True positive:",tp)

from sklearn.metrics import (accuracy_score,recall_score,precision_score,f1_score,classification_report)

a=accuracy_score(y_test,y_pred)
p=precision_score(y_test,y_pred)
r=recall_score(y_test,y_pred)
f1=f1_score(y_test,y_pred)

print("Accuracy: ",a)
print("Precision: ",p)
print("Recall: ",r)
print("F1-Score: ",f1)



from sklearn.metrics import(classification_report,f1_score,average_precision_score,confusion_matrix)

bm=CudaLogisticRegression(max_iter=1000,class_weight="balanced")
bm.fit(x_train,y_train)
yp=bm.predict(x_test)

print("\n=====Balanced Results=======")

print("\nConfusion Matix")
print(confusion_matrix(y_test,yp))

print("\nClassifictaion Report")
print(classification_report(y_test,yp))

print("\nF1_Score")
print(f1_score(y_test,yp))

print("PR-AUC",average_precision_score(y_test,bm.predict_proba(x_test)[:,1]))



import numpy as np

from sklearn.model_selection import train_test_split

from sklearn.metrics import (
    precision_recall_curve,
    confusion_matrix,
    classification_report,
    f1_score,
    average_precision_score
)

# Split training data into training and validation
X_subtrain, X_val, y_subtrain, y_val = train_test_split(
    x_train,
    y_train,
    test_size=0.2,
    random_state=42,
    stratify=y_train
)

# Train balanced model
model = CudaLogisticRegression(
    max_iter=1000,
    class_weight="balanced"
)

model.fit(X_subtrain, y_subtrain)

# Get validation probabilities
y_val_probs = model.predict_proba(X_val)[:, 1]

# Calculate precision and recall at different thresholds
precision, recall, thresholds = precision_recall_curve(
    y_val,
    y_val_probs
)

# Calculate F1 scores
f1_scores = (
    2 * precision[:-1] * recall[:-1]
    / (precision[:-1] + recall[:-1] + 1e-10)
)

# Find optimal threshold
best_index = np.argmax(f1_scores)
best_threshold = thresholds[best_index]

print("\n===== THRESHOLD OPTIMIZATION =====")

print("Best Threshold:", best_threshold)
print("Best Validation F1:", f1_scores[best_index])

# Train final model on complete training data
final_model = CudaLogisticRegression(
    max_iter=1000,
    class_weight="balanced"
)

final_model.fit(x_train, y_train)


y_test_probs = final_model.predict_proba(x_test)[:, 1]

y_test_pred = (
    y_test_probs >= best_threshold
).astype(int)

print("\n===== OPTIMIZED MODEL RESULTS =====")

print("\nConfusion Matrix:")
print(confusion_matrix(y_test, y_test_pred))

print("\nClassification Report:")
print(classification_report(y_test, y_test_pred))

print("F1 Score:", f1_score(y_test, y_test_pred))

print(
    "PR-AUC:",
    average_precision_score(y_test, y_test_probs)
)

import joblib
from pathlib import Path

ARTIFACT_DIR = Path(os.environ.get("SENTINEL_ARTIFACT_DIR", "artifacts"))
ARTIFACT_DIR.mkdir(exist_ok=True)

# Save optimized Logistic Regression
joblib.dump(
    final_model.export(),
    ARTIFACT_DIR / "logistic_model.joblib"
)

# Save threshold
joblib.dump(
    float(best_threshold),
    ARTIFACT_DIR / "logistic_threshold.joblib"
)

# Save feature column order
joblib.dump(
    x_train.columns.tolist(),
    ARTIFACT_DIR / "feature_columns.joblib"
)

print('Logistic model, threshold and feature columns saved.')