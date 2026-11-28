import pytest

from e2b_code_interpreter.charts import ChartType, ScaleType
from e2b_code_interpreter.models import Result


@pytest.mark.parametrize("scale", [{}, {"x_scale": "future-scale"}, {"x_scale": None}])
def test_deserializes_point_chart_with_unknown_scale(scale):
    result = Result(
        chart={
            "type": "line",
            "title": "Example",
            "elements": [],
            "y_scale": "log",
            **scale,
        }
    )

    assert result.chart.type is ChartType.LINE
    assert result.chart.x_scale is ScaleType.UNKNOWN
    assert result.chart.y_scale is ScaleType.LOG


@pytest.mark.parametrize("chart", [{}, {"title": "Example"}, {"type": "future-chart"}])
def test_preserves_chart_with_unknown_type(chart):
    result = Result(chart=chart)

    assert result.chart is not None
    assert result.chart.type is ChartType.UNKNOWN
    assert result.chart.elements == []


def test_preserves_absent_chart_as_absent():
    assert Result().chart is None
