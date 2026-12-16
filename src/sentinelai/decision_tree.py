import pandas as pd
from sklearn.tree import DecisionTreeClassifier
from sklearn.metrics import(
    confusion_matrix,
    classification_report,
    average_precision_score,
    f1_score,
    recall_score,
    accuracy_score,
    precision_score
)
X_train=pd.read_csv("data/processed/X_train.csv")
X_test=pd.read_csv("data/processed/X_test.csv")
Y_test=pd.read_csv("data/processed/Y_test.csv").squeeze()
Y_train=pd.read_csv("data/processed/Y_train.csv").squeeze()

m=DecisionTreeClassifier(max_depth=5,class_weight="balanced",random_state=42)

m.fit(X_train,Y_train)
p=m.predict(X_test)
pp=m.predict_proba(X_test)[:,1]



print(len(p))
cm=confusion_matrix(Y_test,p)
print("\nConfusion matrix")
print(cm)
print("\nClassification Report")
print(classification_report(Y_test,p))
print("\nF1-Score")
print(f1_score(Y_test,p))
print(accuracy_score(Y_test,p))
print(precision_score(Y_test,p))
print(recall_score(Y_test,p))

print("\nAverage precision Score")
print(average_precision_score(Y_test,pp))