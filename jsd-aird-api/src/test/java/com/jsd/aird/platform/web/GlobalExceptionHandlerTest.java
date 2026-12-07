package com.jsd.aird.platform.web;

import java.util.List;

import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.web.HttpRequestMethodNotSupportedException;

import static org.assertj.core.api.Assertions.assertThat;

class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    void returnsMethodNotAllowedWithSupportedMethods() {
        var response = handler.handleUnsupportedMethod(
                new HttpRequestMethodNotSupportedException("GET", List.of("PUT", "DELETE"))
        );

        assertThat(response.getStatusCode().value()).isEqualTo(405);
        assertThat(response.getHeaders().getAllow()).containsExactlyInAnyOrder(HttpMethod.PUT, HttpMethod.DELETE);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().code()).isEqualTo(ApiErrorCode.METHOD_NOT_ALLOWED.code());
    }

    @Test
    void mapsApiExceptionToConfiguredStatusAndCode() {
        var response = handler.handleApiException(
                new ApiException(ApiErrorCode.BAD_REQUEST, "invalid request")
        );

        assertThat(response.getStatusCode().value()).isEqualTo(ApiErrorCode.BAD_REQUEST.httpStatus());
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().code()).isEqualTo(ApiErrorCode.BAD_REQUEST.code());
        assertThat(response.getBody().message()).isEqualTo("invalid request");
    }
}
