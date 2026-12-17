# UiBank Loans: testing every version of an app

A small loan-application web app and its UiPath test automation, kept in one repository with **one
branch per version of the app**. Each branch has the app code (`webapp/`), the tests that go with that
version (the Studio project at the root) and one pipeline (`.github/workflows/test-cloud.yml`) that
deploys the branch's version and runs its Test Manager test set.

| Branch | App version | What the version adds | Package version |
|---|---|---|---|
| `release/1.0` | 1.0 | Sign in, apply, approve or decline on age (18+) and amount (up to $100,000) | 1.0.x |
| `release/2.0` | 2.0 | Yearly income; declined when repayments are more than 40% of income | 2.0.x |
| `main` | 3.0 (latest) | 10-year term, loan purpose, interest rate and monthly payment | 3.0.x |

Feature branches (`feature-*`) are cut from `main` and come back through pull requests.

## The app

Every branch is deployed to its own address on GitHub Pages, and the header shows the version, branch
and commit of what you are looking at:

- `https://<owner>.github.io/<repo>/main/`
- `https://<owner>.github.io/<repo>/release-1.0/`, `.../release-2.0/`
- `https://<owner>.github.io/<repo>/pr-<number>/` for each pull request

Sign in with any user name and the password `Welcome1` (a demo app: there is no real account).
To run it on your machine: `python -m http.server 8091 --directory webapp`, then open http://127.0.0.1:8091.

## The tests

Open `project.json` in UiPath Studio. Test cases are in `Tests/`, the steps in `Workflows/ApplyForLoan.xaml`
and the screen elements in the Object Repository. Each test case has an `in_AppUrl` argument: its default
is the branch's own site, and the pipeline passes the address of the version it just deployed.
In Test Manager each test case declares `in_AppUrl` as a parameter: without it Test Manager drops the
value and the robots test the default site. The pipeline checks the URL the robots received and fails
the run if it is not the one it deployed.

| Test case | Versions |
|---|---|
| ApproveLoanWith3YearTerm (baseline) | all |
| ApproveLoanAtMaximum100000 | all |
| ApproveSmallLoanOf999Dollars | all |
| DeclineApplicantAged17 | all |
| DeclineLoanAbove100000 | all |
| DeclineWhenRepaymentsExceed40PercentOfIncome | 2.0, 3.0 |

## The pipeline

| Event | What runs |
|---|---|
| Push to any branch | Deploy that branch's version |
| Pull request | Deploy the PR's version, run the branch's test set against it, comment the results on the PR, open an issue if a test fails |
| Push to `main` or `release/*` | Deploy, then run that branch's test set (the regression of that version) |
| Actions > UiPath Test Cloud > Run workflow | The same, on demand |

Which test set runs is set by the branch: the first line of `.github/testset.txt` that does not start
with `#`. With no key there, the repository variable `TM_REGRESSION_TESTSET_KEY` is used.

## Failures become GitHub issues: three routes

Each test case in Test Manager has a custom field **Issue route**. When a test case fails, the pipeline
(`.github/uipath/route-failures.mjs`) reads it:

| Issue route | What happens |
|---|---|
| Test Manager Connect | The pipeline raises a Test Manager defect on the failed result. Test Manager Connect syncs the defect to GitHub Issues, and the issue's status back to the defect |
| Manual | Nothing automatic. The job summary links the Test Manager execution; the tester raises the defect on the failed result, and Test Manager Connect syncs it to GitHub Issues |
| Maestro | The Maestro flow *GithubAgenticDevOps* starts: a Defect Analyzer agent triages the failure and looks for a duplicate issue, a reviewer approves in Action Center, and the flow opens the GitHub issue through the Integration Service GitHub connector, with the branch, app version, package version, failure and Test Manager link |
| empty | No issue |

Change the field on a test case in Test Manager to move it to another route; nothing in the repository changes.

## Setup (once)

1. **UiPath**: an external application (confidential) with the Test Manager scopes `TM.Projects`,
   `TM.TestSets`, `TM.TestExecutions` and the scopes to read custom fields and raise defects, plus the
   Orchestrator scopes to start a job (for the Maestro flow); and a Test Manager project linked to an
   Orchestrator folder with serverless robots (the test project is cross-platform).
   - **Maestro route**: an Integration Service GitHub connection, and the Maestro solution
     *GithubAgenticDevOps* (kept in the demo kit) deployed.
   - **Test Manager Connect and Manual routes**: an integration in Test Manager Connect between the Test Manager
     project's defects and this repository's GitHub Issues.
2. **Test Manager**: publish the tests of each release branch from Studio (Publish > Orchestrator
   tenant feed: 1.0.x from `release/1.0`, 2.0.x from `release/2.0`, 3.0.x from `main`), then create one
   test set per version that uses that package version, and a regression set for `main`.
   Commit each set's key to `.github/testset.txt` on its branch.
3. **GitHub repository settings**:
   - Secrets and variables > Actions > **Secrets**: `UIPATH_CLIENT_ID`, `UIPATH_CLIENT_SECRET`
   - **Variables**: `UIPATH_URL` (for example `https://cloud.uipath.com`), `UIPATH_ORG`, `UIPATH_TENANT`,
     `TM_REGRESSION_TESTSET_KEY`, and for the Maestro route `MAESTRO_PROCESS_KEY` and `MAESTRO_FOLDER_KEY`
     (from `uip maestro flow process list`)
   - Actions > General > Workflow permissions: Read and write
   - Pages: Deploy from a branch > `gh-pages` / (root), after the first pipeline run creates it
   - Branches: protect `main` and require the **UiPath Test Cloud / test** check to pass
