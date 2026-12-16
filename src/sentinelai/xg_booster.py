import json
import pandas as pd
from xgboost import DMatrix, XGBClassifier
from sklearn.metrics import(classification_report,f1_score,confusion_matrix,average_precision_score,recall_score,accuracy_score)


x_train=pd.read_csv("data/processed/X_train.csv")
x_test=pd.read_csv("data/processed/X_test.csv")
y_test=pd.read_csv("data/processed/Y_test.csv").squeeze()
y_train=pd.read_csv("data/processed/Y_train.csv").squeeze()

nc=(y_train==0).sum()
pc=(y_train==1).sum()


sw=nc/pc

print("\nXG Boost ")
print("Scale Weight: ",sw)

m=XGBClassifier(
    n_estimators=100,
    subsample=0.8,
    max_depth=4,
    colsample_bytree=0.8,
    learning_rate=0.05,
    objective="binary:logistic",
    n_jobs=2,
    eval_metric="aucpr",
    scale_pos_weight=sw,
    tree_method="hist",
    random_state=42

)

m.fit(x_train,y_train)
p=m.predict(x_test)
pp=m.predict_proba(x_test)[:,1]


print("\nXG Boost Results")
print("\nConfusion Matrix: ",confusion_matrix(y_test,p))
print("\nClassification Report: ",classification_report(y_test,p))
print("\nF1-Score: ",f1_score(y_test,p))
print("\nAccuracy score:",accuracy_score(y_test,p))
print("\nRecall score:",recall_score(y_test,p))
print("PR-AUC: ",average_precision_score(y_test,pp))
