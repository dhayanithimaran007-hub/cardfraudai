import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import(
    f1_score,
    confusion_matrix,
    recall_score,
    precision_score,
    average_precision_score,
    classification_report
)
X_train=pd.read_csv("data/processed/X_train.csv")
X_test=pd.read_csv("data/processed/X_test.csv")
Y_test=pd.read_csv("data/processed/Y_test.csv").squeeze("columns")
Y_train=pd.read_csv("data/processed/Y_train.csv").squeeze("columns")

m = RandomForestClassifier(
    n_estimators=10,
    n_jobs=-1,
    random_state=42,
    max_depth=10,
    class_weight="balanced"
)


m.fit(X_train,Y_train)
p=m.predict(X_test)
pp=m.predict_proba(X_test)[:,1]


print("\nConfusion Matrix")
print(confusion_matrix(Y_test,p))
print("\nClassification Report")
print(classification_report(Y_test,p))
print("\nPrecision")
print(precision_score(Y_test,p))
print("\nRecall")
print(recall_score(Y_test,p))
print("\nF1 Score")
print(f1_score(Y_test,p))

print("Average precison score")
print(average_precision_score(Y_test,pp))



imp=pd.DataFrame({
    "Feature":X_train.columns,
    "Importance":m.feature_importances_
})

imp=imp.sort_values(by="Importance",ascending=False)

print(imp.head(10))