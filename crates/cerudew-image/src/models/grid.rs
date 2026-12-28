//! The reviewed BiRefNet graphs expand every deformable sample into four
//! GatherNDs and duplicate 64 channels per corner (over 4 GiB of activations).
//! ONNX GridSample is the same zero-padded bilinear interpolation. We put
//! samples in convolution order directly, avoiding four full transposes.
//! No learned tensor, input resolution or output precision is changed.
use rten_onnx::onnx::{
    AttributeProto as Attr, AttributeType, DataType, GraphProto, ModelProto, NodeProto as Node,
    TensorProto,
};

fn permutation(axes: &[i64]) -> Vec<Attr> {
    vec![Attr {
        name: Some("perm".into()),
        ints: axes.into(),
        r#type: Some(AttributeType::INTS),
        ..Default::default()
    }]
}

struct Grid<'a> {
    graph: &'a mut GraphProto,
    prefix: &'a str,
}
impl Grid<'_> {
    fn op(&mut self, name: &str, kind: &str, input: Vec<String>, attribute: Vec<Attr>) -> String {
        let id = format!("{}grid_{name}", self.prefix);
        self.graph.node.push(Node {
            op_type: Some(kind.into()),
            name: Some(id.clone()),
            input,
            output: vec![id.clone()],
            attribute,
            ..Default::default()
        });
        id
    }
    fn ints(&mut self, name: &str, values: &[i64]) -> String {
        let id = format!("{}grid_{name}", self.prefix);
        self.graph.initializer.push(TensorProto {
            name: Some(id.clone()),
            data_type: Some(DataType::INT64),
            dims: vec![values.len() as i64],
            int64_data: values.to_vec(),
            ..Default::default()
        });
        id
    }
    fn scalar(&mut self, name: &str, value: f32) -> String {
        let id = format!("{}grid_{name}", self.prefix);
        self.graph.initializer.push(TensorProto {
            name: Some(id.clone()),
            data_type: Some(DataType::FLOAT),
            float_data: vec![value],
            ..Default::default()
        });
        id
    }
    fn reshape(&mut self, name: &str, data: String, dims: &[i64]) -> String {
        let shape = self.ints(&format!("{name}_shape"), dims);
        self.op(name, "Reshape", vec![data, shape], vec![])
    }
    fn replace(&mut self, block: &[Node]) -> Option<()> {
        let key = |i: usize| block[i].name.as_deref()?.strip_prefix(self.prefix);
        if key(4)? != "Mul"
            || key(8)? != "Add"
            || key(116)? != "Reshape_20"
            || key(117)? != "Conv"
            || key(119)? != "Add_3"
        {
            return None;
        }
        let tensor = block[7].attribute.first()?.t.as_ref()?;
        let &[1, 1, samples, 2, h, w] = tensor.dims.as_slice() else {
            return None;
        };
        let k = match samples {
            1 => 1,
            9 => 3,
            49 => 7,
            _ => return None,
        };
        if h != w || !matches!(w, 32 | 64 | 128 | 256) {
            return None;
        }
        let pad = (k / 2).max(1) as f32;
        self.graph.node.extend_from_slice(&block[..9]);
        let coords = self.reshape(
            "offsets",
            block[8].output.first()?.clone(),
            &[1, k, k, 2, h, w],
        );
        let order = self.ints("order", &[1, 0]);
        let axis = Attr {
            name: Some("axis".into()),
            i: Some(3),
            r#type: Some(AttributeType::INT),
            ..Default::default()
        };
        let xy = self.op("xy", "Gather", vec![coords, order], vec![axis]);
        let xy = self.op(
            "pixelOrder",
            "Transpose",
            vec![xy],
            permutation(&[0, 4, 1, 5, 2, 3]),
        );
        let xy = self.reshape("positions", xy, &[1, h * k, w * k, 2]);
        // The exported coordinates include padding. For align_corners=0
        // the center of pixel p maps to 2 * (p - pad + 0.5) / w - 1.
        let scale = self.scalar("scale", 2. / w as f32);
        let bias = self.scalar("bias", (0.5 - pad) * 2. / w as f32 - 1.);
        let scaled = self.op("scaled", "Mul", vec![xy, scale], vec![]);
        let grid = self.op("normalized", "Add", vec![scaled, bias], vec![]);
        let pixels = self.op(
            "sample",
            "GridSample",
            vec![block[0].input.first()?.clone(), grid],
            vec![],
        );
        let mask = self.reshape(
            "weights",
            block[4].output.first()?.clone(),
            &[1, k, k, h, w],
        );
        let mask = self.op(
            "weightOrder",
            "Transpose",
            vec![mask],
            permutation(&[0, 3, 1, 4, 2]),
        );
        let mask = self.reshape("mask", mask, &[1, 1, h * k, w * k]);
        let mut conv = block[117].clone();
        *conv.input.first_mut()? = self.op("modulated", "Mul", vec![pixels, mask], vec![]);
        self.graph.node.push(conv);
        self.graph.node.extend_from_slice(&block[118..]);
        Some(())
    }
}

/// Call only for the two specific reviewed SHA-256 digests. Other revisions
/// use the original graph until their padding, opset and layout are checked.
pub(super) fn optimize(data: &[u8]) -> Option<Vec<u8>> {
    let mut model = ModelProto::parse_buf(data).ok()?;
    let graph = model.graph.as_mut()?;
    let nodes = std::mem::take(&mut graph.node);
    let mut rest = nodes.as_slice();
    let mut groups = 0;
    while let Some((node, tail)) = rest.split_first() {
        if let Some(prefix) = node
            .name
            .as_deref()
            .and_then(|s| s.strip_suffix("offset_conv/Conv"))
        {
            Grid { graph, prefix }.replace(rest.get(..120)?)?;
            groups += 1;
            rest = &rest[120..];
        } else {
            graph.node.push(node.clone());
            rest = tail;
        }
    }
    if groups != 20 {
        return None;
    }
    graph.value_info.clear();
    drop(nodes);
    model.write_buf().ok()
}
