import pandas as pd
import seaborn as sns
import matplotlib.pyplot as plt

df=pd.read_csv("data/raw/creditcard.csv")
print("Shape")
print(df.shape)
print("\nColumn name")
print(df.columns.tolist())
print("\nFirst 5 row")
print(df.head())
print("\nData type")
print(df.dtypes)
print("\nNull values")
print(df.isnull().sum())
print("\nDuplicated values")
print(df.duplicated().sum())
print("\nDescription")
print(df.describe())
print("\nClass Distribution")
print(df["Class"].value_counts())
print("\nClass Percentage")
print(df["Class"].value_counts(normalize=True)*100)
print("\nFraud vs legitimate")
print(df.groupby("Class")["Amount"].describe())
print("\nCorrelation with Class")
print(df.corr()["Class"].sort_values(ascending=False))
print("\nUnique")
print(df.nunique())

print("\nDuplicate Rows")
d=(df[df.duplicated(keep=False)])
print(len(d))
print(d["Class"].value_counts())

sns.countplot(data=df,x="Class")
plt.title("Fraud vs Legitimate")
plt.xlabel("Class (0=Normal) (1=Fraud)")
plt.ylabel("Transaction Count")
plt.show()

sns.histplot(
    data=df,
    x="Amount",
    hue="Class",
    bins=50,
    log_scale=(False,True)

)
plt.title("Transaction Amount Distribution")
plt.show()


sns.heatmap(df.corr(numeric_only=True),cmap="coolwarm",center=0)
plt.title("Deature Correlation map")
plt.show()

