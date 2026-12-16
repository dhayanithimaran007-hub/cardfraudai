import pandas as pd
from sklearn.metrics import (confusion_matrix,classification_report,recall_score,precision_score,accuracy_score,f1_score,average_precision_score)
from sklearn.model_selection import (train_test_split,StratifiedKFold,cross_val_score,RandomizedSearchCV)

import joblib
import os




from xgboost import XGBClassifier

X_train=pd.read_csv("data/processed/X_train.csv")
Y_train=pd.read_csv("data/processed/Y_train.csv").squeeze()
X_test=pd.read_csv("data/processed/X_test.csv")
Y_test=pd.read_csv("data/processed/Y_test.csv").squeeze()

Xtr,Xval,Ytr,Yval=train_test_split(
    X_train,Y_train,
    test_size=0.2,
    stratify=Y_train,
    random_state=42
)
n=(Ytr==0).sum()
p=(Ytr==1).sum()
sp=n/p

m=XGBClassifier(
    n_estimators=500,
    max_depth=4,
    subsample=0.7,
    colsample_bytree=0.8,
    random_state=42,
    n_jobs=2,
    eval_metric="aucpr",
    objective="binary:logistic",
    learning_rate=0.1,
    tree_method="hist",
    scale_pos_weight=sp,
    gamma=0,
    reg_lambda=2,
    min_child_weight=3,
    device="cuda"


)
"""params={
    "n_estimators":[200,300,400,500],
    "max_depth":[3,4,5,6],
    "learning_rate":[0.01,0.03,0.05,0.1],
    "colsample_bytree":[0.7,0.8,0.9,1.0],
    "subsample":[0.7,0.8,0.9,1.0],
    "min_child_weight":[1,3,5,7],
    "gamma":[0,0.1,0.2,0.3]
}
skf=StratifiedKFold(
    n_splits=5,
    shuffle=True,
    random_state=42
)"""



""""search=RandomizedSearchCV(
    estimator=m,
    param_distributions=params,
    n_iter=8,
    n_jobs=1,
    cv=skf,
    scoring="average_precision",
    random_state=42,
    verbose=1
)

search.fit(X_train,Y_train)
print("\nBest param")
print(search.best_params_)

print("\nBest score")
print(search.best_score_)"""

m.fit(X_train,Y_train)

p=m.predict(X_test)
pp=m.predict_proba(X_test)[:,1]


"""for i,s in enumerate(ss):
    print(f"Fold:{i+1} Score:{s:.4f}")

print("Average:",ss.mean())
print("Standard Deviation:",ss.std())"""

print("XG Booster Tuned Results:")
print("Confusion matrix:",confusion_matrix(Y_test,p))
print("Classification report:",classification_report(Y_test,p))
print("Recall :",recall_score(Y_test,p))
print("F1:",f1_score(Y_test,p))
print("accuracy:",accuracy_score(Y_test,p))
print("precision:",precision_score(Y_test,p))
print("Average p score:",average_precision_score(Y_test,pp))

os.makedirs("models",exist_ok=True)
joblib.dump(m,"models/xgboost_tuned.joblib")

print("Model saved succesfully")

import json
with open("models/feature_columns.json","w") as f:
    json.dump(list(X_train.columns),f,indent=4)


print("features saved successfully")