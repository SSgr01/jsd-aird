package com.jsd.aird.iam.api;

public final class DepartmentScopeSql {
    private DepartmentScopeSql() {}

    public static String includes(String departmentColumn, String organizationColumn, String actorExpression) {
        return departmentColumn + " IN (WITH RECURSIVE descendants AS ("
                + "SELECT department_id AS id FROM iam.app_user WHERE id = " + actorExpression
                + " AND organization_id = " + organizationColumn
                + " UNION ALL SELECT child.id FROM iam.department child JOIN descendants parent ON child.parent_id = parent.id"
                + " WHERE child.organization_id = " + organizationColumn
                + ") SELECT id FROM descendants)";
    }

    public static String includesDepartment(String departmentColumn, String organizationColumn, String viewerDepartmentColumn) {
        return departmentColumn + " IN (WITH RECURSIVE descendants AS (SELECT " + viewerDepartmentColumn
                + " AS id UNION ALL SELECT child.id FROM iam.department child JOIN descendants parent"
                + " ON child.parent_id = parent.id WHERE child.organization_id = " + organizationColumn
                + ") SELECT id FROM descendants)";
    }
}
