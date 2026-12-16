import pandas as pd

df=pd.read_csv("data/raw/creditcard.csv")

print("\nShape")
print(df.shape)

print("\nNull values")
print(df.isnull().sum())

print("\nDuplicated values")
print(df.duplicated().sum())

print("\nData Types")
print(df.dtypes)

print("\nClass")
print(df["Class"].value_counts())

print("\nClass Percentage")
print(df["Class"].value_counts(normalize=True)*100)

d=df[df.duplicated(keep=False)]
print("\nDuplicated shape")
print(d.shape)

print("\nD Class Distribution")
print(d["Class"].value_counts())


dp=(df.duplicated().sum()/len(df))*100;
print("\nD Percentage")
print(dp)
print("\nSome D")
print(d.head(10))


rtr=df[df.duplicated(keep="first")]

print("\nRows will e removed")
print(rtr)

print("\nRtr Distribution")
print(rtr.value_counts())

print("\nrtr p")
print(rtr["Class"].value_counts(normalize=True)*100)

print("\nF records will bne removed")
print((rtr["Class"]==1).sum())

od=df.copy();
df=df.drop_duplicates(keep="first").copy()


print("\n=====Duplicate Removal======")
print("\nShape")
print("Original d:",od.shape)
print("Duplicate removed:",df.shape)

print("Rows removed",len(od)-len(df))

print("\nClass Distribution")
print(df['Class'].value_counts())

print("\nClass Percentage")
print(df["Class"].value_counts(normalize=True)*100)

print("\nRemaining Duplicates")
print(df.duplicated().sum())


x=df.drop("Class",axis=1)
y=df["Class"]

print("X Shape:",x.shape)
print("Y Shape:",y.shape)


from sklearn.model_selection import train_test_split

x_train,x_test,y_train,y_test=train_test_split(
    x,
    y,
    test_size=0.2,
    random_state=42,
    stratify=y
)


print("\nTrain Test Split")

print("X_train Shape:",x_train.shape)
print("X_test Shape:",x_test.shape)

print("Y_train Shape:",y_train.shape)
print("Y_test Shape:",y_test.shape)



print("\nTraining Distribuition")
print(y_train.value_counts())

print("\nTesting Distribution")
print(y_test.value_counts())

print("\nTraining p")
print(y_train.value_counts(normalize=True)*100)
print("\nTesting p")
print(y_test.value_counts(normalize=True)*100)

from sklearn.preprocessing import StandardScaler
s=StandardScaler()
Sca=["Time","Amount"]

x_train_s=x_train.copy()
x_test_s=x_test.copy()

x_train_s[Sca]=s.fit_transform(x_train[Sca])
x_test_s[Sca]=s.transform(x_test[Sca])


print("\n======Feature Scaling========")
print(x_train_s[Sca].describe())
print(x_test_s[Sca].describe())

print("\nOriginal Amount")
print(x_train["Amount"].head(10))
print("\nScaled Amount")
print(x_train_s['Amount'].head(10))

from sklearn.utils.class_weight import compute_class_weight

import numpy as np
clas=np.array([0,1])
w=compute_class_weight(
    class_weight="balanced",
    classes=clas,
    y=y_train
)
cw=dict(zip(clas,w))

print("\nClass Weights")
print("Legitimate:",cw[0])
print("Fraud:",cw[1])

print("Ratio:",cw[1]/cw[0])

import os
import joblib

os.makedirs("data/processed",exist_ok=True)

x_train_s.to_csv("data/processed/X_train.csv",index=False)
x_test_s.to_csv("data/processed/X_test.csv",index=False)

y_train.to_csv("data/processed/Y_train.csv",index=False)
y_test.to_csv("data/processed/Y_test.csv",index=False)

joblib.dump(s,"artifacts/scaler.joblib")
print("Success")